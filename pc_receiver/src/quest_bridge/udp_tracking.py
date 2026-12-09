"""Session-scoped, independently compressed tracking snapshots over UDP."""

from __future__ import annotations

import asyncio
import json
import logging
import secrets
import struct
import zlib
from typing import Any, Callable

log = logging.getLogger("quest_bridge.udp")
HEADER = struct.Struct("<16sIBB")
CHUNK_SIZE = 1200 - HEADER.size
MAX_RAW_SIZE = 65536


class TrackingDatagrams(asyncio.DatagramProtocol):
    def __init__(self, deliver: Callable[[dict[str, Any]], None]):
        self.deliver = deliver
        self.reset()

    def reset(self) -> None:
        self.token = b""
        self.peer = ""
        self.last_seq: int | None = None
        self.pending: dict[int, list[bytes | None]] = {}

    def begin(self, peer: str) -> bytes:
        self.reset()
        self.peer = peer
        self.token = secrets.token_bytes(16)
        return self.token

    @staticmethod
    def _newer(seq: int, reference: int) -> bool:
        return 0 < (seq - reference) % (1 << 32) < (1 << 31)

    def datagram_received(self, data: bytes, addr: tuple) -> None:
        if addr[0] != self.peer or not HEADER.size < len(data) <= 1200:
            return
        token, seq, index, count = HEADER.unpack_from(data)
        if token != self.token or not 0 <= index < count <= 32:
            return
        if self.last_seq is not None and not self._newer(seq, self.last_seq):
            return
        parts = self.pending.get(seq)
        if parts is None:
            if len(self.pending) >= 4:
                del self.pending[next(iter(self.pending))]
            parts = self.pending[seq] = [None] * count
        if len(parts) != count or parts[index] is not None:
            return
        parts[index] = data[HEADER.size:]
        if None in parts:
            return

        del self.pending[seq]
        try:
            decoder = zlib.decompressobj(-zlib.MAX_WBITS)
            raw = decoder.decompress(b"".join(part for part in parts if part is not None), MAX_RAW_SIZE + 1)
            if len(raw) > MAX_RAW_SIZE or not decoder.eof or decoder.unused_data:
                return
            pose = json.loads(raw)
        except (zlib.error, ValueError, UnicodeError, RecursionError):
            return
        if not isinstance(pose, dict):
            return
        if self.last_seq is None:
            log.info("receiving UDP tracking from %s", addr[0])
        self.last_seq = seq
        self.pending = {s: p for s, p in self.pending.items() if self._newer(s, seq)}
        self.deliver(pose)
