"""Exchange a tracking frame, negotiate WebRTC over TCP, and decode returned video."""
import asyncio
import json
import socket

from aiortc import RTCConfiguration, RTCPeerConnection, RTCSessionDescription

from quest_bridge import QuestBridge
from quest_bridge.protocol import CMD, HEAD_PC_TO_VR, PacketParser, pack


def test_bidirectional_loopback():
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        port = reservation.getsockname()[1]

    with QuestBridge(host="127.0.0.1", port=port, discovery=False, video="test-pattern") as bridge:
        asyncio.run(asyncio.wait_for(exchange(port, bridge), timeout=20))


async def exchange(port, bridge):
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    peer = RTCPeerConnection(RTCConfiguration(iceServers=[]))

    def send(name, value):
        message = json.dumps({"functionName": name, "value": value}).encode()
        writer.write(pack(CMD.TO_CONTROLLER_FUNCTION, message, pc_to_vr=False))

    async def messages():
        parser = PacketParser(accept_head=HEAD_PC_TO_VR)
        while data := await reader.read(65536):
            for packet in parser.feed(data):
                yield json.loads(packet.data)

    signals = messages()
    try:
        writer.write(pack(CMD.CONNECT, b"loopback|-1", pc_to_vr=False))
        send("Tracking", {"Head": {"pose": "0,1.6,0,0,0,0,1"}, "timeStampNs": 123})
        frame = await asyncio.to_thread(bridge.wait_frame, 5)
        assert frame.head.position.tolist() == [0, 1.6, 0]
        assert frame.timestamp_ns == 123
        assert bridge.stats().device_sn == "loopback"
        policy = await anext(signals)
        assert policy["functionName"] == "BridgeControl" and policy["value"]["payload"]["enabled"]

        send("StartReceivePcCamera", {"codec": "webrtc", "width": 160, "height": 96, "fps": 15})
        offer = await anext(signals)
        assert offer["functionName"] == "WebRtcOffer"
        await peer.setRemoteDescription(RTCSessionDescription(**offer["value"]))
        await peer.setLocalDescription(await peer.createAnswer())
        answer = peer.localDescription
        send("WebRtcAnswer", {"type": answer.type, "sdp": answer.sdp})
        video = await peer.getReceivers()[0].track.recv()
        rgb = video.to_ndarray(format="rgb24")
        assert rgb.shape == (96, 160, 3) and rgb.max() > rgb.min()

        bridge.set_video_enabled(False)
        assert (await anext(signals))["value"]["payload"]["enabled"] is False
    finally:
        await signals.aclose()
        await peer.close()
        writer.close()
        await writer.wait_closed()
