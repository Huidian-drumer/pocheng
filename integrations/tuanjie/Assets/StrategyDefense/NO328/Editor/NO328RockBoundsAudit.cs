using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace StrategyDefense.NO328.Editor
{
    /// <summary>One-shot, source-scene read-only evidence extractor.</summary>
    public static class NO328RockBoundsAudit
    {
        private const string SourceScene =
            "Assets/TARBO-TowerDefensePack/Demo/Tarbo Rush_River.unity";

        public static void RunBatch()
        {
            try
            {
                Scene scene = EditorSceneManager.OpenScene(SourceScene, OpenSceneMode.Single);
                GameObject rocks = scene.GetRootGameObjects()
                    .FirstOrDefault(item => string.Equals(item.name, "Rocks", StringComparison.Ordinal));
                if (rocks == null) throw new InvalidOperationException("Rocks root was not found.");

                string projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
                string outputDirectory = Path.Combine(projectRoot, "Evidence", "NO328SceneAudit");
                Directory.CreateDirectory(outputDirectory);
                string output = Path.Combine(outputDirectory, "Tarbo_Rush_River.rocks.csv");
                var builder = new StringBuilder();
                builder.AppendLine("path,centerX,centerY,centerZ,sizeX,sizeY,sizeZ,minX,minY,minZ,maxX,maxY,maxZ");
                foreach (Transform child in rocks.transform.Cast<Transform>().OrderBy(item => item.name, StringComparer.Ordinal))
                {
                    Renderer[] renderers = child.GetComponentsInChildren<Renderer>(true);
                    if (renderers.Length == 0) continue;
                    Bounds bounds = renderers[0].bounds;
                    for (int index = 1; index < renderers.Length; index++) bounds.Encapsulate(renderers[index].bounds);
                    Append(builder, "Rocks/" + child.name, bounds);
                }
                File.WriteAllText(output, builder.ToString(), new UTF8Encoding(false));
                Debug.Log("[NO328_ROCK_BOUNDS_READY] " + output);
                EditorApplication.Exit(0);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                EditorApplication.Exit(2);
            }
        }

        private static void Append(StringBuilder builder, string path, Bounds bounds)
        {
            builder.Append('"').Append(path.Replace("\"", "\"\"")).Append('"');
            float[] values =
            {
                bounds.center.x, bounds.center.y, bounds.center.z,
                bounds.size.x, bounds.size.y, bounds.size.z,
                bounds.min.x, bounds.min.y, bounds.min.z,
                bounds.max.x, bounds.max.y, bounds.max.z
            };
            foreach (float value in values)
                builder.Append(',').Append(value.ToString("R", CultureInfo.InvariantCulture));
            builder.AppendLine();
        }
    }
}
