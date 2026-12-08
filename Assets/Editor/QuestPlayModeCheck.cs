using QuestBridge.Camera;
using QuestBridge.Network;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

// Run with -executeMethod QuestPlayModeCheck.Run while a test-pattern receiver is advertising.
[InitializeOnLoad]
public static class QuestPlayModeCheck
{
    const string Pending = "QuestBridge.PlayModeCheck";
    static QuestPlayModeCheck()
    {
        EditorApplication.update += Poll;
    }

    public static void Run()
    {
        EditorSceneManager.OpenScene("Assets/Scenes/QuestBridge.unity");
        SessionState.SetFloat(Pending, (float)EditorApplication.timeSinceStartup + 60);
        EditorApplication.EnterPlaymode();
    }

    static void Poll()
    {
        float deadline = SessionState.GetFloat(Pending, 0);
        if (deadline == 0) return;
        if (EditorApplication.timeSinceStartup > deadline)
        {
            Debug.LogError("Timed out waiting for tracking connection and decoded PC video.");
            Finish(1);
            return;
        }
        if (!EditorApplication.isPlaying) return;
        var tcp = Object.FindFirstObjectByType<QuestTcpClient>();
        var video = Object.FindFirstObjectByType<WebRtcCameraReceiver>();
        if (tcp == null || tcp.State != SocketState.Working || video == null || !video.HasVideoSignal || video.FrameCount < 3) return;
        Debug.Log($"Quest Bridge play mode received {video.FrameCount} frames at {video.Texture.width}x{video.Texture.height}.");
        Finish(0);
    }

    static void Finish(int result)
    {
        SessionState.EraseFloat(Pending);
        EditorApplication.Exit(result);
    }
}
