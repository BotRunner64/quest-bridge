using System;
using System.Collections.Generic;
using System.Net;
using QuestBridge.Camera;
using QuestBridge.Network;
using UnityEngine;
using UnityEngine.UI;
using UnityEngine.XR;

namespace QuestBridge
{
    public class QuestBridgeApp : MonoBehaviour
    {
        [Serializable] class VideoPolicy { public bool enabled, auto_preview; }
        [Serializable] class Control { public string channel, type; public VideoPolicy payload; }
        [Serializable] class Envelope { public Control value; }

        QuestTcpClient tcp;
        UdpDiscovery discovery;
        WebRtcCameraReceiver video;
        TrackingCollector tracking;
        Text status;
        RawImage preview;
        float nextSample, nextRetry, nextStatus;
        int selected;
        bool lastX, lastY;
        static readonly string[] channels = { "Head", "Controllers", "Hands", "Body" };
        bool wantVideo, allowVideo, lastButton;

        void Start()
        {
            Application.targetFrameRate = 72;
            var inputs = new List<XRInputSubsystem>();
            SubsystemManager.GetSubsystems(inputs);
            foreach (var input in inputs)
                input.TrySetTrackingOriginMode(TrackingOriginModeFlags.Floor);

            tracking = new TrackingCollector();
            tcp = gameObject.AddComponent<QuestTcpClient>();
            tcp.DeviceSN = SystemInfo.deviceUniqueIdentifier;
            tcp.autoReconnect = false;
            video = gameObject.AddComponent<WebRtcCameraReceiver>();
            tcp.OnFunctionReceived += OnFunction;
            tcp.OnDisconnected += () => { allowVideo = wantVideo = false; video.StopPreview(); };
            discovery = gameObject.AddComponent<UdpDiscovery>();
            discovery.OnServerFound += (host, port) =>
            {
                if (tcp.State != SocketState.Working && tcp.State != SocketState.Connecting)
                    Connect(host, port);
            };
            BuildPanel();
            if (!ConnectFromIntent()) discovery.StartListening();
        }

        bool ConnectFromIntent()
        {
#if UNITY_ANDROID && !UNITY_EDITOR
            using var player = new AndroidJavaClass("com.unity3d.player.UnityPlayer");
            using var activity = player.GetStatic<AndroidJavaObject>("currentActivity");
            using var intent = activity.Call<AndroidJavaObject>("getIntent");
            string host = intent.Call<string>("getStringExtra", "bridge_host");
            int port = intent.Call<int>("getIntExtra", "bridge_port", NetCMD.DEFAULT_TCP_PORT);
            if (IPAddress.TryParse(host, out _) && port > 0 && port <= 65535)
            {
                Connect(host, port);
                return true;
            }
#endif
            return false;
        }

        void Connect(string host, int port)
        {
            tcp.serverPort = port;
            tcp.autoReconnect = true;
            tcp.Connect(host);
        }

        void OnFunction(string name, string json)
        {
            if (name == "BridgeControl")
            {
                var control = JsonUtility.FromJson<Envelope>(json)?.value;
                if (control?.channel != "video" || control.type != "set_policy" || control.payload == null) return;
                allowVideo = control.payload.enabled;
                SetPreview(allowVideo && control.payload.auto_preview);
            }
            else if (wantVideo)
                video.HandleFunction(name, json);
        }

        void SetPreview(bool enabled)
        {
            wantVideo = enabled;
            if (enabled)
            {
                video.StartPreview(tcp, 1280, 720, 30, 4000000);
                nextRetry = Time.unscaledTime + 12;
            }
            else video.StopPreview();
        }

        void Update()
        {
            if (tcp == null) return;
            bool connected = tcp.State == SocketState.Working;
            UpdateTrackingControls();
            if (connected && Time.unscaledTime >= nextSample)
            {
                nextSample = Mathf.Max(nextSample + 1f / 72f, Time.unscaledTime);
                tcp.EnqueueTracking(tracking.Collect());
            }
            var right = InputDevices.GetDeviceAtXRNode(XRNode.RightHand);
            right.TryGetFeatureValue(CommonUsages.primaryButton, out bool button);
            if (connected && allowVideo && button && !lastButton) SetPreview(!wantVideo);
            lastButton = button;
            if (connected && wantVideo && video.ShouldRetry && Time.unscaledTime >= nextRetry)
                SetPreview(true);
            preview.texture = video.Texture;
            preview.enabled = wantVideo && video.Texture != null;
            if (Time.unscaledTime < nextStatus) return;
            nextStatus = Time.unscaledTime + 0.15f;
            status.text = connected
                ? $"Quest Bridge    •    {tcp.serverAddress}:{tcp.serverPort}\nTracking: {tcp.TrackingTransport}" +
                  (allowVideo ? $"    |    Video: {video.Status}    |    A: video" : "") +
                  $"\n{channels[selected]} {(SelectedEnabled ? "ON" : "OFF")}    |    X: select    Y: toggle"
                : $"Quest Bridge    •    {tcp.State}\nStart quest-bridge-receiver on the same LAN";
        }

        bool SelectedEnabled => selected switch {
            0 => tracking.HeadEnabled, 1 => tracking.ControllersEnabled,
            2 => tracking.HandsEnabled, _ => tracking.BodyEnabled
        };

        void UpdateTrackingControls()
        {
            var left = InputDevices.GetDeviceAtXRNode(XRNode.LeftHand);
            left.TryGetFeatureValue(CommonUsages.primaryButton, out bool x);
            left.TryGetFeatureValue(CommonUsages.secondaryButton, out bool y);
            if (x && !lastX) selected = (selected + 1) % channels.Length;
            if (y && !lastY)
            {
                switch (selected)
                {
                    case 0: tracking.HeadEnabled = !tracking.HeadEnabled; break;
                    case 1: tracking.ControllersEnabled = !tracking.ControllersEnabled; break;
                    case 2: tracking.HandsEnabled = !tracking.HandsEnabled; break;
                    case 3: tracking.BodyEnabled = !tracking.BodyEnabled; break;
                }
            }
            lastX = x;
            lastY = y;
        }

        void BuildPanel()
        {
            var canvas = new GameObject("Bridge panel", typeof(RectTransform), typeof(Canvas));
            canvas.GetComponent<Canvas>().renderMode = RenderMode.WorldSpace;
            var panel = (RectTransform)canvas.transform;
            panel.SetParent(UnityEngine.Camera.main.transform, false);
            panel.localPosition = new Vector3(0, -0.05f, 1.5f);
            panel.localScale = Vector3.one * 0.001f;
            panel.sizeDelta = new Vector2(960, 640);

            preview = AddElement<RawImage>(panel, "PC video", new Vector2(0, 15), new Vector2(896, 504));
            preview.enabled = false;
            var backdrop = AddElement<Image>(panel, "Status bar", new Vector2(0, -275), new Vector2(930, 100));
            backdrop.color = new Color(0.04f, 0.08f, 0.12f, 0.9f);
            status = AddElement<Text>(panel, "Connection", new Vector2(0, -275), new Vector2(914, 98));
            status.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            status.fontSize = 24;
            status.alignment = TextAnchor.MiddleCenter;
        }

        static T AddElement<T>(RectTransform parent, string label, Vector2 center, Vector2 size) where T : Graphic
        {
            var element = new GameObject(label, typeof(RectTransform), typeof(T)).GetComponent<T>();
            element.rectTransform.SetParent(parent, false);
            element.rectTransform.anchoredPosition = center;
            element.rectTransform.sizeDelta = size;
            return element;
        }
    }
}
