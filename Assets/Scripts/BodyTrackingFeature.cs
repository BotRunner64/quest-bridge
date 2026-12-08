using System;
using System.Runtime.InteropServices;
using UnityEngine;
using UnityEngine.XR.OpenXR;
using UnityEngine.XR.OpenXR.Features;
#if UNITY_EDITOR
using UnityEditor;
using UnityEditor.XR.OpenXR.Features;
#endif

namespace QuestBridge
{
#if UNITY_EDITOR
    [OpenXRFeature(UiName = "Quest Bridge Body Tracking", Company = "Quest Bridge",
        Desc = "Stream Meta body joint locations in the current application space.",
        Version = "1.0.0", FeatureId = "org.questbridge.body",
        BuildTargetGroups = new[] { BuildTargetGroup.Android },
        OpenxrExtensionStrings = "XR_FB_body_tracking XR_META_body_tracking_full_body XR_KHR_convert_timespec_time")]
#endif
    public class BodyTrackingFeature : OpenXRFeature
    {
        // ABI of XR_FB_body_tracking and XR_KHR_convert_timespec_time on Android arm64.
        [StructLayout(LayoutKind.Sequential)]
        struct CreateInfo { public int type; public IntPtr next; public int set; }
        [StructLayout(LayoutKind.Sequential)]
        struct LocateInfo { public int type; public IntPtr next; public ulong space; public long time; }
        [StructLayout(LayoutKind.Sequential)]
        struct Locations
        {
            public int type; public IntPtr next; public uint active; public float confidence;
            public uint count; public IntPtr joints; public uint skeletonChanges; public long time;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct Joint { public ulong flags; public Quaternion rotation; public Vector3 position; }
        [StructLayout(LayoutKind.Sequential)]
        struct Timespec { public long seconds, nanoseconds; }

        delegate int GetProc(ulong instance, string name, out IntPtr address);
        delegate int Create(ulong session, ref CreateInfo info, out ulong tracker);
        delegate int DestroyTracker(ulong tracker);
        delegate int Locate(ulong tracker, ref LocateInfo info, ref Locations results);
        delegate int ConvertTime(ulong instance, ref Timespec time, out long xrTime);
        [DllImport("libc")] static extern int clock_gettime(int clockId, out Timespec time);

        Create create;
        DestroyTracker destroyTracker;
        Locate locate;
        ConvertTime convertTime;
        ulong instance, tracker;
        IntPtr joints;
        int jointCount;
        static readonly int stride = Marshal.SizeOf<Joint>();
        // OpenXR joint indices in the PC SDK's 24-joint order. Leg indices require the full-body set.
        static readonly int[] mapping = {
            1,70,77,2,71,78,3,73,80,5,76,83,6,8,13,7,10,15,11,16,19,45,18,44
        };

        protected override bool OnInstanceCreate(ulong xrInstance)
        {
            instance = xrInstance;
            var getProc = Marshal.GetDelegateForFunctionPointer<GetProc>(xrGetInstanceProcAddr);
            create = Load<Create>(getProc, "xrCreateBodyTrackerFB");
            destroyTracker = Load<DestroyTracker>(getProc, "xrDestroyBodyTrackerFB");
            locate = Load<Locate>(getProc, "xrLocateBodyJointsFB");
            convertTime = Load<ConvertTime>(getProc, "xrConvertTimespecTimeToTimeKHR");
            return create != null && destroyTracker != null && locate != null && convertTime != null;
        }

        T Load<T>(GetProc proc, string name) where T : Delegate
        {
            return proc(instance, name, out var ptr) == 0 && ptr != IntPtr.Zero
                ? Marshal.GetDelegateForFunctionPointer<T>(ptr) : null;
        }

        protected override void OnSessionBegin(ulong session)
        {
            var info = new CreateInfo { type = 1000076001 };
            if (OpenXRRuntime.IsExtensionEnabled("XR_META_body_tracking_full_body"))
            {
                info.set = 1000274000;
                if (create(session, ref info, out tracker) == 0) jointCount = 84;
            }
            if (jointCount == 0)
            {
                info.set = 0;
                if (create(session, ref info, out tracker) != 0) return;
                jointCount = 70;
            }
            joints = Marshal.AllocHGlobal(jointCount * stride);
        }

        protected override void OnSessionEnd(ulong session) => Release();
        protected override void OnSessionDestroy(ulong session) => Release();

        void Release()
        {
            if (joints != IntPtr.Zero) Marshal.FreeHGlobal(joints);
            if (tracker != 0) destroyTracker(tracker);
            joints = IntPtr.Zero;
            tracker = 0;
            jointCount = 0;
        }

        public bool Sample(TrackingCollector.Joint[] output)
        {
            if (joints == IntPtr.Zero || clock_gettime(1, out var now) != 0 ||
                convertTime(instance, ref now, out long xrTime) != 0) return false;
            var info = new LocateInfo { type = 1000076002, space = GetCurrentAppSpace(), time = xrTime };
            var data = new Locations { type = 1000076005, joints = joints, count = (uint)jointCount };
            if (info.space == 0 || locate(tracker, ref info, ref data) != 0 || data.active == 0) return false;
            for (int i = 0; i < mapping.Length; i++)
            {
                int index = mapping[i];
                var joint = index < jointCount
                    ? Marshal.PtrToStructure<Joint>(IntPtr.Add(joints, index * stride)) : default;
                output[i].s = (int)joint.flags;
                // Body is already in OpenXR right-handed coordinates.
                output[i].p = (joint.flags & 3) == 3
                    ? TrackingCollector.FormatPose(joint.position, joint.rotation) : "";
            }
            return true;
        }
    }
}
