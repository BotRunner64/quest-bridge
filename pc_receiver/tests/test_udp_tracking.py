import asyncio
import json
import socket
import zlib

import pytest

from quest_bridge.protocol import CMD, PacketParser, pack
from quest_bridge.tcp_server import QuestBridgeServer
from quest_bridge.udp_tracking import HEADER, TrackingDatagrams


def packets(token, seq, raw):
    compressor = zlib.compressobj(wbits=-15)
    compressed = compressor.compress(raw) + compressor.flush()
    split = len(compressed) // 2
    return [HEADER.pack(token, seq, index, 2) + part for index, part in enumerate(
        (compressed[:split], compressed[split:]))]


def test_udp_reorder_loss_duplicate_and_session_replacement():
    received = []
    decoder = TrackingDatagrams(received.append)
    peer = ("127.0.0.1", 1234)
    token = decoder.begin(peer[0])
    older = packets(token, 5, b'{"seq":5}')
    newer = packets(token, 6, b'{"seq":6}')
    for part in (older[0], newer[1], newer[1], newer[0], older[1], *newer):
        decoder.datagram_received(part, peer)
    decoder.begin(peer[0])
    for part in packets(token, 7, b'{"seq":7}'):
        decoder.datagram_received(part, peer)
    assert received == [{"seq": 6}]


def test_udp_rejects_invalid_or_oversized_snapshot():
    decoder = TrackingDatagrams(lambda _: pytest.fail("unexpected frame"))
    peer = ("127.0.0.1", 1234)
    token = decoder.begin(peer[0])
    for raw in (b'!', b'[]', b'{"p":"' + b'a' * 65536 + b'"}'):
        for part in packets(token, 1, raw):
            decoder.datagram_received(part, peer)


def test_negotiated_udp_delivers_one_frame_and_ignores_tcp_duplicates():
    async def run():
        received = []
        server = QuestBridgeServer(host="127.0.0.1", port=0, on_tracking=received.append)
        await server.start()
        addr = server._server.sockets[0].getsockname()
        reader, writer = await asyncio.open_connection(*addr)
        try:
            writer.write(pack(CMD.SEND_VERSION, b"QuestBridge|0.2.0|udp1", pc_to_vr=False))
            offer = list(PacketParser().feed(await asyncio.wait_for(reader.readexactly(31), 2)))
            assert len(offer) == 1 and offer[0].cmd == CMD.TRACKING_UDP
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender:
                for part in packets(offer[0].data, 1, b'{"seq":1}'):
                    sender.sendto(part, addr)
            for _ in range(100):
                if received:
                    break
                await asyncio.sleep(.005)
            msg = json.dumps({"functionName": "Tracking", "value": {"seq": 2}}).encode()
            writer.write(pack(CMD.TO_CONTROLLER_FUNCTION, msg, pc_to_vr=False))
            writer.write(pack(CMD.CLIENT_HEARTBEAT, b"", pc_to_vr=False))
            await asyncio.wait_for(reader.readexactly(15), 2)
            assert received == [{"seq": 1}]
        finally:
            writer.close()
            await writer.wait_closed()
            await server.stop()
    asyncio.run(run())
