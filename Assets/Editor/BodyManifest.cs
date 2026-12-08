using System.IO;
using System.Xml;
using UnityEditor.Android;

public class BodyManifest : IPostGenerateGradleAndroidProject
{
    const string Android = "http://schemas.android.com/apk/res/android";

    public int callbackOrder => 500;

    public void OnPostGenerateGradleAndroidProject(string path)
    {
        string file = Path.Combine(path, "src/main/AndroidManifest.xml");
        var doc = new XmlDocument();
        doc.Load(file);
        SetElement(doc, "uses-permission", "com.oculus.permission.BODY_TRACKING");
        SetElement(doc, "uses-feature", "com.oculus.software.body_tracking")
            .SetAttribute("required", Android, "false");
        doc.Save(file);
    }

    static XmlElement SetElement(XmlDocument doc, string tag, string name)
    {
        // Unity can reuse the generated manifest for an incremental build.
        var root = doc.DocumentElement;
        var ns = new XmlNamespaceManager(doc.NameTable);
        ns.AddNamespace("android", Android);
        var existing = root.SelectNodes($"{tag}[@android:name='{name}']", ns);
        foreach (XmlNode node in existing) root.RemoveChild(node);
        var element = doc.CreateElement(tag);
        element.SetAttribute("name", Android, name);
        root.AppendChild(element);
        return element;
    }
}
