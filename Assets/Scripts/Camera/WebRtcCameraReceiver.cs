using System;
using System.Collections;
using Unity.WebRTC;
using UnityEngine;
using QuestBridge.Network;

namespace QuestBridge.Camera
{
    public class WebRtcCameraReceiver : MonoBehaviour
    {
        private RTCPeerConnection _peer;
        private VideoStreamTrack _videoTrack;
        private Texture _texture;
        private QuestTcpClient _tcp;
        private Coroutine _updateCoroutine;
        private Coroutine _resetCoroutine;
        private string _status = "Idle";
        private int _frameCount;
        private bool _ignorePeerStateChanges;
        private float _previewStartedAt = -1f;
        private float _disconnectedAt = -1f;
        private float _lastFrameAt = -1f;

        public Texture Texture => _texture;
        public string Status => _status;
        public int FrameCount => _frameCount;
        public bool IsActive => _peer != null;
        public bool HasVideoSignal => _texture != null && _frameCount > 0;
        public bool ShouldRetry
        {
            get
            {
                float now = Time.realtimeSinceStartup;
                bool initialTimedOut = !HasVideoSignal && _previewStartedAt >= 0f && now - _previewStartedAt >= InitialPreviewTimeout;
                bool disconnectedTimedOut = _disconnectedAt > 0f && now - _disconnectedAt >= DisconnectedRetryTimeout;
                bool stalled = HasVideoSignal && now - _lastFrameAt >= DisconnectedRetryTimeout;
                return initialTimedOut || disconnectedTimedOut || stalled;
            }
        }

        private const float InitialPreviewTimeout = 10f;
        private const float DisconnectedRetryTimeout = 12f;

        public void StartPreview(QuestTcpClient tcp, int width, int height, int fps, int bitrate)
        {
            StopPreview();
            _tcp = tcp;
            if (_tcp == null || _tcp.State != SocketState.Working)
            {
                _status = "TCP disconnected";
                return;
            }

            _status = "Requesting WebRTC offer";
            _frameCount = 0;
            _previewStartedAt = Time.realtimeSinceStartup;
            _disconnectedAt = -1f;
            _lastFrameAt = -1f;
            EnsureWebRtcUpdateLoop();
            string cameraJson = $"{{\"codec\":\"webrtc\",\"source\":\"frames\",\"width\":{width},\"height\":{height},\"fps\":{fps},\"bitrate\":{bitrate}}}";
            _tcp.SendFunction("StartReceivePcCamera", cameraJson);
            Debug.Log("[WebRtcCameraReceiver] Sent StartReceivePcCamera codec=webrtc");
        }

        public void StopPreview()
        {
            bool wasActive = _previewStartedAt >= 0;
            if (wasActive && _tcp != null && _tcp.State == SocketState.Working)
                _tcp.SendFunction("StopReceivePcCamera", "\"\"");

            ResetPeer(clearSignal: true);
            _status = "Idle";
            _previewStartedAt = -1f;
            _disconnectedAt = -1f;
            _lastFrameAt = -1f;
        }

        private void ResetPeer(bool clearSignal)
        {
            if (_resetCoroutine != null)
            {
                StopCoroutine(_resetCoroutine);
                _resetCoroutine = null;
            }

            _videoTrack?.Dispose();
            _videoTrack = null;
            if (clearSignal)
                _texture = null;
            var peer = _peer;
            _peer = null;
            if (peer != null)
            {
                _ignorePeerStateChanges = true;
                try
                {
                    // Dispose closes the peer and tolerates prior WebRTC shutdown.
                    peer.Dispose();
                }
                finally
                {
                    _ignorePeerStateChanges = false;
                }
            }
            if (clearSignal)
                _frameCount = 0;
        }

        public void HandleFunction(string functionName, string json)
        {
            if (functionName == "WebRtcOffer")
                StartCoroutine(HandleOffer(json));
            else if (functionName == "WebRtcIceCandidate")
                HandleRemoteIce(json);
        }

        private IEnumerator HandleOffer(string json)
        {
            EnsureWebRtcUpdateLoop();
            ResetPeer(clearSignal: false);
            CreatePeer();
            string sdp = ExtractString(json, "sdp");
            string type = ExtractString(json, "type");
            if (string.IsNullOrEmpty(sdp))
            {
                _status = "Bad WebRTC offer";
                Debug.LogWarning("[WebRtcCameraReceiver] WebRtcOffer missing SDP");
                yield break;
            }

            _status = "Applying offer";
            var offer = new RTCSessionDescription { type = RTCSdpType.Offer, sdp = sdp };
            var peer = _peer;
            var remoteOp = peer.SetRemoteDescription(ref offer);
            yield return remoteOp;
            if (peer != _peer) yield break;
            if (remoteOp.IsError)
            {
                _status = "Offer failed";
                Debug.LogError($"[WebRtcCameraReceiver] SetRemoteDescription failed: {remoteOp.Error.message}");
                yield break;
            }

            var answerOp = _peer.CreateAnswer();
            yield return answerOp;
            if (peer != _peer) yield break;
            if (answerOp.IsError)
            {
                _status = "Answer failed";
                Debug.LogError($"[WebRtcCameraReceiver] CreateAnswer failed: {answerOp.Error.message}");
                yield break;
            }

            var answer = answerOp.Desc;
            var localOp = _peer.SetLocalDescription(ref answer);
            yield return localOp;
            if (peer != _peer) yield break;
            if (localOp.IsError)
            {
                _status = "Local answer failed";
                Debug.LogError($"[WebRtcCameraReceiver] SetLocalDescription failed: {localOp.Error.message}");
                yield break;
            }

            _tcp.SendFunction("WebRtcAnswer", $"{{\"type\":\"answer\",\"sdp\":{QuoteJson(answer.sdp)}}}");
            _status = string.IsNullOrEmpty(type) ? "Answer sent" : $"Answer sent ({type})";
            Debug.Log("[WebRtcCameraReceiver] WebRTC answer sent");
        }

        private void CreatePeer()
        {
            if (_peer != null)
                return;

            var configuration = new RTCConfiguration
            {
                iceServers = Array.Empty<RTCIceServer>()
            };
            _peer = new RTCPeerConnection(ref configuration);

            _peer.OnIceCandidate = candidate =>
            {
                if (candidate == null || _tcp == null)
                    return;
                string payload = "{" +
                    $"\"candidate\":{QuoteJson(candidate.Candidate)}," +
                    $"\"sdpMid\":{QuoteJson(candidate.SdpMid)}," +
                    $"\"sdpMLineIndex\":{candidate.SdpMLineIndex}" +
                    "}";
                _tcp.SendFunction("WebRtcIceCandidate", payload);
            };

            _peer.OnConnectionStateChange = state =>
            {
                if (_ignorePeerStateChanges)
                    return;

                _status = $"WebRTC {state}";
                if (state == RTCPeerConnectionState.Disconnected)
                {
                    if (_disconnectedAt < 0f)
                        _disconnectedAt = Time.realtimeSinceStartup;
                }
                else
                {
                    _disconnectedAt = -1f;
                }

                if (state == RTCPeerConnectionState.Failed ||
                    state == RTCPeerConnectionState.Closed)
                {
                    SchedulePeerReset("Preview interrupted", clearSignal: true);
                }

                Debug.Log($"[WebRtcCameraReceiver] Connection state: {state}");
            };

            _peer.OnTrack = e =>
            {
                if (e.Track is VideoStreamTrack track)
                {
                    _videoTrack = track;
                    _videoTrack.OnVideoReceived += texture =>
                    {
                        _texture = texture;
                        _status = "Preview active";
                    };
                    StartCoroutine(MonitorDecode(_peer));
                    _status = "Video track received";
                    Debug.Log("[WebRtcCameraReceiver] Video track received");
                }
            };
        }

        private IEnumerator MonitorDecode(RTCPeerConnection peer)
        {
            // OnVideoReceived reports texture creation/resizing, not each decoded frame.
            var interval = new WaitForSecondsRealtime(1);
            while (peer == _peer)
            {
                var op = peer.GetStats();
                yield return op;
                if (!op.IsError)
                {
                    using var report = op.Value;
                    if (peer != _peer) yield break;
                    foreach (var stat in report.Stats.Values)
                    {
                        if (stat is RTCInboundRTPStreamStats inbound && inbound.kind == "video" &&
                            inbound.framesDecoded > _frameCount)
                        {
                            _frameCount = (int)inbound.framesDecoded;
                            _lastFrameAt = Time.realtimeSinceStartup;
                        }
                    }
                }
                yield return interval;
            }
        }

        private void HandleRemoteIce(string json)
        {
            if (_peer == null)
                return;
            string candidate = ExtractString(json, "candidate");
            if (string.IsNullOrEmpty(candidate))
                return;
            var init = new RTCIceCandidateInit
            {
                candidate = candidate,
                sdpMid = ExtractString(json, "sdpMid"),
                sdpMLineIndex = ExtractNullableInt(json, "sdpMLineIndex")
            };
            _peer.AddIceCandidate(new RTCIceCandidate(init));
        }

        private void SchedulePeerReset(string status, bool clearSignal)
        {
            if (_resetCoroutine != null)
                return;

            _resetCoroutine = StartCoroutine(ResetPeerNextFrame(status, clearSignal));
        }

        private IEnumerator ResetPeerNextFrame(string status, bool clearSignal)
        {
            yield return null;
            _resetCoroutine = null;
            ResetPeer(clearSignal);
            _status = status;
        }

        private void EnsureWebRtcUpdateLoop()
        {
            if (_updateCoroutine == null)
                _updateCoroutine = StartCoroutine(WebRTC.Update());
        }

        private static string ExtractString(string json, string key)
        {
            string needle = $"\"{key}\"";
            int keyIndex = json.IndexOf(needle, StringComparison.Ordinal);
            if (keyIndex < 0) return string.Empty;
            int colon = json.IndexOf(':', keyIndex + needle.Length);
            if (colon < 0) return string.Empty;
            int start = json.IndexOf('"', colon + 1);
            if (start < 0) return string.Empty;
            var result = new System.Text.StringBuilder();
            bool escape = false;
            for (int i = start + 1; i < json.Length; i++)
            {
                char c = json[i];
                if (escape)
                {
                    switch (c)
                    {
                        case 'n': result.Append('\n'); break;
                        case 'r': result.Append('\r'); break;
                        case 't': result.Append('\t'); break;
                        case '\\': result.Append('\\'); break;
                        case '"': result.Append('"'); break;
                        default: result.Append(c); break;
                    }
                    escape = false;
                }
                else if (c == '\\')
                    escape = true;
                else if (c == '"')
                    return result.ToString();
                else
                    result.Append(c);
            }
            return string.Empty;
        }

        private static int? ExtractNullableInt(string json, string key)
        {
            string needle = $"\"{key}\"";
            int keyIndex = json.IndexOf(needle, StringComparison.Ordinal);
            if (keyIndex < 0) return null;
            int colon = json.IndexOf(':', keyIndex + needle.Length);
            if (colon < 0) return null;
            int start = colon + 1;
            while (start < json.Length && char.IsWhiteSpace(json[start])) start++;
            int end = start;
            while (end < json.Length && char.IsDigit(json[end])) end++;
            if (end == start) return null;
            return int.TryParse(json.Substring(start, end - start), out int value) ? value : null;
        }

        private static string QuoteJson(string value)
        {
            if (value == null) return "null";
            return "\"" + value.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "\\r").Replace("\n", "\\n") + "\"";
        }

        private void OnDestroy()
        {
            StopPreview();
        }
    }
}
