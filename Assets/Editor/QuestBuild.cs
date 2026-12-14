using System;
using System.IO;
using Unity.XR.CoreUtils;
using QuestBridge;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEditor.XR.Management;
using UnityEditor.XR.Management.Metadata;
using UnityEditor.XR.OpenXR.Features;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SpatialTracking;
using UnityEngine.XR.ARFoundation;
using UnityEngine.XR.Hands.OpenXR;
using UnityEngine.XR.OpenXR.Features.Interactions;
using UnityEngine.XR.OpenXR.Features.Meta;
using UnityEngine.XR.Management;
using UnityEngine.XR.OpenXR;

public static class QuestBuild
{
    const string ScenePath = "Assets/Scenes/QuestBridge.unity";
    const BuildTargetGroup Android = BuildTargetGroup.Android;

    [MenuItem("Quest Bridge/Build Android APK")]
    public static void Build()
    {
        if (EditorUserBuildSettings.activeBuildTarget != BuildTarget.Android)
            throw new InvalidOperationException("Switch the active build target to Android first.");
        PlayerSettings.companyName = "BotRunner64";
        PlayerSettings.productName = "Quest Bridge";
        PlayerSettings.bundleVersion = "0.2.0";
        PlayerSettings.SetApplicationIdentifier(NamedBuildTarget.Android, "org.questbridge.client");
        PlayerSettings.SetScriptingBackend(NamedBuildTarget.Android, ScriptingImplementation.IL2CPP);
        PlayerSettings.Android.targetArchitectures = AndroidArchitecture.ARM64;
        PlayerSettings.Android.minSdkVersion = AndroidSdkVersions.AndroidApiLevel32;
        PlayerSettings.Android.targetSdkVersion = AndroidSdkVersions.AndroidApiLevel35;
        PlayerSettings.Android.optimizedFramePacing = false;
        PlayerSettings.Android.forceInternetPermission = true;
        PlayerSettings.defaultInterfaceOrientation = UIOrientation.LandscapeLeft;
        PlayerSettings.colorSpace = ColorSpace.Linear;
        PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.Android, false);
        PlayerSettings.SetGraphicsAPIs(BuildTarget.Android, new[] { GraphicsDeviceType.Vulkan });

        if (!EditorBuildSettings.TryGetConfigObject(XRGeneralSettings.k_SettingsKey,
                out XRGeneralSettingsPerBuildTarget targets))
        {
            targets = ScriptableObject.CreateInstance<XRGeneralSettingsPerBuildTarget>();
            AssetDatabase.CreateAsset(targets, "Assets/QuestXRSettings.asset");
            EditorBuildSettings.AddConfigObject(XRGeneralSettings.k_SettingsKey, targets, true);
        }
        if (!targets.HasManagerSettingsForBuildTarget(Android))
            targets.CreateDefaultManagerSettingsForBuildTarget(Android);
        if (!XRPackageMetadataStore.AssignLoader(targets.ManagerSettingsForBuildTarget(Android),
                typeof(OpenXRLoader).FullName, Android))
            throw new InvalidOperationException("Could not configure Android OpenXR loader.");
        FeatureHelpers.RefreshFeatures(Android);
        foreach (string id in new[] {
            "com.unity.openxr.feature.metaquest", "com.unity.openxr.feature.input.oculustouch",
            "com.unity.openxr.feature.input.metaquestplus",
            "com.unity.openxr.feature.compositionlayers", "com.unity.openxr.feature.arfoundation-meta-session",
            "com.unity.openxr.feature.arfoundation-meta-camera", BoundaryVisibilityFeature.featureId,
            "org.questbridge.body"
        })
        {
            var feature = FeatureHelpers.GetFeatureWithIdForBuildTarget(Android, id);
            if (!feature) throw new InvalidOperationException("Missing OpenXR feature " + id);
            feature.enabled = true;
            EditorUtility.SetDirty(feature);
        }

        // XR Hands and the Microsoft interaction profile share a feature ID in this package version.
        var settings = OpenXRSettings.GetSettingsForBuildTargetGroup(Android);
        settings.GetFeature<MicrosoftHandInteraction>().enabled = false;
        settings.GetFeature<HandTracking>().enabled = true;

        // The Meta OpenXR plug-in waits for visible passthrough before suppression can succeed.
        var boundary = new SerializedObject(settings.GetFeature<BoundaryVisibilityFeature>());
        var suppress = boundary.FindProperty("m_SuppressVisibility");
        if (suppress == null)
            throw new BuildFailedException("Missing Meta OpenXR Suppress Visibility setting.");
        suppress.boolValue = true;
        boundary.ApplyModifiedPropertiesWithoutUndo();

        if (!File.Exists(ScenePath))
        {
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene);
            var camera = new GameObject("Head", typeof(Camera), typeof(TrackedPoseDriver), typeof(ARCameraManager));
            new GameObject("AR Session", typeof(ARSession));
            var origin = new GameObject("Tracking origin", typeof(XROrigin)).GetComponent<XROrigin>();
            var offset = new GameObject("Camera offset");
            offset.transform.SetParent(origin.transform, false);
            camera.transform.SetParent(offset.transform, false);
            origin.CameraFloorOffsetObject = offset;
            origin.Camera = camera.GetComponent<Camera>();
            origin.RequestedTrackingOriginMode = XROrigin.TrackingOriginMode.Floor;
            camera.tag = "MainCamera";
            var view = camera.GetComponent<Camera>();
            view.clearFlags = CameraClearFlags.SolidColor;
            view.backgroundColor = Color.clear;
            view.nearClipPlane = 0.05f;
            new GameObject("Quest Bridge", typeof(QuestBridgeApp));
            EditorSceneManager.SaveScene(scene, ScenePath);
        }
        EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ScenePath, true) };
        AssetDatabase.SaveAssets();
        Directory.CreateDirectory("Builds");
        var report = BuildPipeline.BuildPlayer(new[] { ScenePath }, "Builds/quest-bridge.apk",
            BuildTarget.Android, BuildOptions.None);
        if (report.summary.result != BuildResult.Succeeded)
            throw new BuildFailedException("Quest Bridge build failed: " + report.summary.result);
    }
}
