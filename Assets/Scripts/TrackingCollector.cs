using System;
using System.Globalization;
using UnityEngine;
using UnityEngine.XR;
using UnityEngine.XR.Hands;
using UnityEngine.XR.Hands.OpenXR;
using UnityEngine.XR.OpenXR;

namespace QuestBridge
{
    public sealed class TrackingCollector
    {
        [Serializable] public class Joint { public string p; public int s; public float r; }
        [Serializable] class HeadState { public string pose; }
        [Serializable] class ControllerState
        {
            public string pose;
            public float axisX, axisY, grip, trigger;
            public bool axisClick, primaryButton, secondaryButton, menuButton;
        }
        [Serializable] class Controllers { public ControllerState left = new(), right = new(); }
        [Serializable] class HandState
        {
            public bool isActive;
            public int count;
            public Joint[] HandJointLocations = Array.Empty<Joint>();
        }
        [Serializable] class Hands { public HandState leftHand = new(), rightHand = new(); }
        [Serializable] class BodyState { public int len; public Joint[] joints = Array.Empty<Joint>(); }
        [Serializable] class AppState { public bool focus; }
        [Serializable] class Frame
        {
            public long timeStampNs;
            public AppState appState = new();
            public HeadState Head = new();
            public Controllers Controller = new();
            public Hands Hand = new();
            public BodyState Body = new();
        }

        readonly Frame frame = new();
        readonly Joint[] left = NewJoints(26), right = NewJoints(26), body = NewJoints(24);
        readonly BodyTrackingFeature bodyFeature = OpenXRSettings.Instance?.GetFeature<BodyTrackingFeature>();

        static Joint[] NewJoints(int count)
        {
            var joints = new Joint[count];
            for (int i = 0; i < count; i++) joints[i] = new Joint();
            return joints;
        }

        public bool HeadEnabled = true, ControllersEnabled = true, HandsEnabled = true, BodyEnabled = true;
        static readonly Controllers inactiveControllers = new();
        readonly Controllers controllers = new();

        public string Collect()
        {
            frame.timeStampNs = (long)(Time.realtimeSinceStartupAsDouble * 1e9);
            frame.appState.focus = Application.isFocused;
            frame.Head.pose = HeadEnabled ? DevicePose(InputDevices.GetDeviceAtXRNode(XRNode.Head)) : "";
            frame.Controller = ControllersEnabled ? controllers : inactiveControllers;
            if (ControllersEnabled)
            {
                ReadController(XRNode.LeftHand, controllers.left);
                ReadController(XRNode.RightHand, controllers.right);
            }
            var hands = HandsEnabled ? HandTracking.subsystem : null;
            ReadHand(hands != null && hands.running ? hands.leftHand : default, frame.Hand.leftHand, left);
            ReadHand(hands != null && hands.running ? hands.rightHand : default, frame.Hand.rightHand, right);
            bool active = BodyEnabled && bodyFeature != null && bodyFeature.enabled && bodyFeature.Sample(body);
            frame.Body.joints = active ? body : Array.Empty<Joint>();
            frame.Body.len = frame.Body.joints.Length;
            return JsonUtility.ToJson(frame);
        }

        static string DevicePose(InputDevice device)
        {
            if (device.TryGetFeatureValue(CommonUsages.isTracked, out bool tracked) && tracked &&
                device.TryGetFeatureValue(CommonUsages.trackingState, out var state) &&
                (state & (InputTrackingState.Position | InputTrackingState.Rotation)) ==
                         (InputTrackingState.Position | InputTrackingState.Rotation) &&
                device.TryGetFeatureValue(CommonUsages.devicePosition, out var p) &&
                device.TryGetFeatureValue(CommonUsages.deviceRotation, out var q))
                return FromUnity(p, q);
            return "";
        }

        static void ReadController(XRNode node, ControllerState state)
        {
            var dev = InputDevices.GetDeviceAtXRNode(node);
            state.pose = (dev.characteristics & InputDeviceCharacteristics.Controller) != 0 ? DevicePose(dev) : "";
            dev.TryGetFeatureValue(CommonUsages.primary2DAxis, out var axis);
            state.axisX = axis.x;
            state.axisY = axis.y;
            dev.TryGetFeatureValue(CommonUsages.primary2DAxisClick, out state.axisClick);
            dev.TryGetFeatureValue(CommonUsages.grip, out state.grip);
            dev.TryGetFeatureValue(CommonUsages.trigger, out state.trigger);
            dev.TryGetFeatureValue(CommonUsages.primaryButton, out state.primaryButton);
            dev.TryGetFeatureValue(CommonUsages.secondaryButton, out state.secondaryButton);
            dev.TryGetFeatureValue(CommonUsages.menuButton, out state.menuButton);
        }

        static void ReadHand(XRHand hand, HandState state, Joint[] joints)
        {
            state.isActive = hand.isTracked;
            state.HandJointLocations = hand.isTracked ? joints : Array.Empty<Joint>();
            state.count = state.HandJointLocations.Length;
            for (int i = 0; i < state.count; i++)
            {
                // XR Hands orders wrist before palm. The wire protocol uses OpenXR order.
                int index = i == 0 ? 1 : i == 1 ? 0 : i;
                var joint = hand.GetJoint(XRHandJointIDUtility.FromIndex(index));
                bool valid = joint.TryGetPose(out var pose);
                joints[i].p = valid ? FromUnity(pose.position, pose.rotation) : "";
                joints[i].s = valid ? 3 : 0;
                joint.TryGetRadius(out joints[i].r);
            }
        }

        static string FromUnity(Vector3 p, Quaternion q) =>
            FormatPose(new Vector3(p.x, p.y, -p.z), new Quaternion(-q.x, -q.y, q.z, q.w));

        internal static string FormatPose(Vector3 p, Quaternion q) => string.Format(
            CultureInfo.InvariantCulture, "{0:F6},{1:F6},{2:F6},{3:F6},{4:F6},{5:F6},{6:F6}",
            p.x, p.y, p.z, q.x, q.y, q.z, q.w);
    }
}
