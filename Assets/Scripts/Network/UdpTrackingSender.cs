using System;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Text;

namespace QuestBridge.Network
{
    // One independently decodable snapshot, split below the path MTU.
    internal sealed class UdpTrackingSender : IDisposable
    {
        const int HeaderSize = 22, ChunkSize = 1178;
        readonly Socket socket;
        readonly EndPoint peer;
        readonly byte[] packet = new byte[HeaderSize + ChunkSize];
        uint sequence;

        public UdpTrackingSender(IPEndPoint peer, byte[] token)
        {
            this.peer = peer;
            Buffer.BlockCopy(token, 0, packet, 0, 16);
            socket = new Socket(peer.AddressFamily, SocketType.Dgram, ProtocolType.Udp);
            socket.Blocking = false;
        }

        public void Send(string json)
        {
            byte[] raw = Encoding.UTF8.GetBytes(json);
            if (raw.Length > 65536) return;
            using var buffer = new MemoryStream();
            using (var encoder = new DeflateStream(buffer, CompressionLevel.Fastest, true))
                encoder.Write(raw, 0, raw.Length);
            int length = (int)buffer.Length;
            int chunks = (length + ChunkSize - 1) / ChunkSize;
            if (chunks == 0 || chunks > 32) return;

            ++sequence;
            for (int i = 0; i < 4; i++) packet[16 + i] = (byte)(sequence >> (8 * i));
            packet[21] = (byte)chunks;
            for (int i = 0; i < chunks; i++)
            {
                packet[20] = (byte)i;
                int size = Math.Min(ChunkSize, length - i * ChunkSize);
                Buffer.BlockCopy(buffer.GetBuffer(), i * ChunkSize, packet, HeaderSize, size);
                try { socket.SendTo(packet, 0, HeaderSize + size, SocketFlags.None, peer); }
                catch (SocketException e) when (e.SocketErrorCode == SocketError.WouldBlock ||
                    e.SocketErrorCode == SocketError.NoBufferSpaceAvailable) { return; }
            }
        }

        public void Dispose() => socket.Dispose();
    }
}
