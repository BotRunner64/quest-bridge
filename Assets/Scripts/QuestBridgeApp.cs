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
        RectTransform statusBar;
        RawImage preview;
        float nextSample, nextRetry, nextStatus, showDetailsUntil;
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
            tcp.OnConnected += () => ShowDetails(6f);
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
                if (allowVideo != control.payload.enabled) ShowDetails();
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
            if (connected && allowVideo && button && !lastButton)
            {
                SetPreview(!wantVideo);
                ShowDetails();
            }
            lastButton = button;
            if (connected && wantVideo && video.ShouldRetry && Time.unscaledTime >= nextRetry)
                SetPreview(true);
            var texture = video.Texture;
            preview.enabled = connected && wantVideo && texture != null;
            if (preview.texture != texture)
            {
                preview.texture = texture;
                if (texture != null)
                {
                    float fit = Mathf.Min(896f / texture.width, 504f / texture.height);
                    preview.rectTransform.sizeDelta = new Vector2(texture.width, texture.height) * fit;
                }
            }
            if (Time.unscaledTime < nextStatus) return;
            nextStatus = Time.unscaledTime + 0.15f;
            UpdateStatus();
        }

        void ShowDetails(float seconds = 4f)
        {
            showDetailsUntil = Mathf.Max(showDetailsUntil, Time.unscaledTime + seconds);
            nextStatus = 0;
        }

        void UpdateStatus()
        {
            var state = tcp.State;
            if (state != SocketState.Working)
            {
                SetStatus(state switch
                {
                    SocketState.None => "Start quest-bridge-receiver on the same network",
                    SocketState.Connecting => $"Connecting to {tcp.serverAddress}",
                    _ => $"Connection lost    Retrying {tcp.serverAddress}"
                });
                return;
            }

            bool details = Time.unscaledTime < showDetailsUntil;
            bool trackingOff = !tracking.HeadEnabled && !tracking.ControllersEnabled &&
                               !tracking.HandsEnabled && !tracking.BodyEnabled;
            string message = null;
            if (trackingOff) message = "Tracking off";
            else if (details) message = $"{tcp.serverAddress}:{tcp.serverPort}    {tcp.TrackingTransport}";
            if (wantVideo && !preview.enabled)
            {
                // Keep signalling steps in the logs instead of flashing each one in the headset.
                string waiting = video.Status == "Preview interrupted" ? "Video interrupted" : "Waiting for video";
                message = message == null ? waiting : message + "    " + waiting;
            }
            if (details || trackingOff)
            {
                message += $"\n{channels[selected]} {(SelectedEnabled ? "on" : "off")}    X  Select    Y  Toggle";
                if (allowVideo) message += wantVideo ? "    A  Hide video" : "    A  Show video";
            }
            else if (message != null && allowVideo) message += "    A  Cancel";
            SetStatus(message);
        }

        void SetStatus(string message)
        {
            if (string.IsNullOrEmpty(message))
            {
                if (statusBar.gameObject.activeSelf) statusBar.gameObject.SetActive(false);
                return;
            }
            if (statusBar.gameObject.activeSelf && status.text == message) return;
            statusBar.gameObject.SetActive(true);
            status.text = message;
            var size = new Vector2(Mathf.Min(900, Mathf.Ceil(status.preferredWidth)), 0);
            status.rectTransform.sizeDelta = size;
            size.y = Mathf.Ceil(status.preferredHeight);
            status.rectTransform.sizeDelta = size;
            statusBar.sizeDelta = size + new Vector2(40, 22);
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
            if ((x && !lastX) || (y && !lastY)) ShowDetails();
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
            var backdrop = AddElement<Image>(panel, "Status bar", Vector2.zero, Vector2.zero);
            backdrop.color = new Color(0.07f, 0.08f, 0.09f, 0.9f);
            statusBar = backdrop.rectTransform;
            // Keep the top edge below the video even when a second line appears.
            statusBar.pivot = new Vector2(0.5f, 1);
            statusBar.anchoredPosition = new Vector2(0, -253);
            status = AddElement<Text>(statusBar, "Connection", Vector2.zero, Vector2.zero);
            status.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            status.fontSize = 26;
            status.lineSpacing = 1.15f;
            status.verticalOverflow = VerticalWrapMode.Overflow;
            status.alignment = TextAnchor.MiddleCenter;
            statusBar.gameObject.SetActive(false);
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
