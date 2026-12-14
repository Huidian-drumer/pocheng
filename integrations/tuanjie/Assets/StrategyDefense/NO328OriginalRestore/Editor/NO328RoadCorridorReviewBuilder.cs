using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using StrategyDefense.NO328OriginalRestore;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using Debug = UnityEngine.Debug;

namespace StrategyDefense.NO328OriginalRestore.Editor
{
    /// <summary>
    /// Creates a route-review derivative from the already-approved clean
    /// production copy.  The environment is never reconstructed or edited.
    /// </summary>
    public static class NO328RoadCorridorReviewBuilder
    {
        private const string TaskId = "NO328_ORIGINAL_ENVIRONMENT_RESTORE_AND_GAMEPLAY_BINDING";
        private const string Scope = "ROAD_CORRIDOR_CALIBRATION_ONLY";
        private const string SourceScene =
            "Assets/TARBO-TowerDefensePack/Demo/Tarbo Rush_River.unity";
        private const string ProtectedProductionScene =
            "Assets/StrategyDefense/NO328/Generated/Scenes/MAP01_FRONTIER_VILLAGE_NO328_PRODUCTION.unity";
        private const string CleanProductionScene =
            "Assets/StrategyDefense/NO328OriginalRestore/Generated/Scenes/NO328_PRODUCTION_CLEAN_RUNTIME.unity";
        private const string ReviewScene =
            "Assets/StrategyDefense/NO328OriginalRestore/Generated/Scenes/NO328_ORIGINAL_ROAD_CORRIDOR_REVIEW.unity";
        private const string ContractWorkspaceRelative =
            "config/maps/NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json";
        private const string ContractAsset =
            "Assets/StreamingAssets/config/maps/NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json";
        private const string FontPath =
            "Assets/StrategyDefense/G45/ThirdParty/NotoSansSC/NotoSansCJKsc-Regular.otf";
        private const string BuildFolderName = "NO328OriginalRoadCorridorReview";
        private const string EnvironmentRootName = "NO328 Rush River Environment - Preserved Source Copy";

        [Serializable]
        private sealed class BuildManifest
        {
            public string task = TaskId;
            public string scope = Scope;
            public string generatedAtUtc;
            public string engineVersion;
            public string sourceScene;
            public string sourceSceneSha256Before;
            public string sourceSceneSha256After;
            public bool sourceSceneUnchanged;
            public string protectedProductionScene;
            public string protectedProductionSceneSha256Before;
            public string protectedProductionSceneSha256After;
            public bool protectedProductionSceneUnchanged;
            public string cleanProductionScene;
            public string cleanProductionSceneSha256Before;
            public string cleanProductionSceneSha256After;
            public bool cleanProductionSceneUnchanged;
            public string reviewScene;
            public string contractWorkspacePath;
            public string contractAssetPath;
            public string contractFileSha256;
            public int environmentRendererCount;
            public int activeEnabledRendererCount;
            public bool permanentRouteGeometryCreated;
            public string gameplayConnectionState;
            public string executable;
            public string launcher;
            public string result;
            public double buildSeconds;
            public long buildBytes;
            public int buildFileCount;
            public int errors;
            public int warnings;
            public string notes;
        }

        [MenuItem("Strategy Defense/NO328/Build Original Road Corridor Review")]
        public static void BuildWindowsFromMenu()
        {
            BuildWindows();
        }

        // -executeMethod StrategyDefense.NO328OriginalRestore.Editor.NO328RoadCorridorReviewBuilder.BuildWindowsBatch
        public static void BuildWindowsBatch()
        {
            try
            {
                BuildWindows();
                EditorApplication.Exit(0);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                try
                {
                    string folder = Path.Combine(ProjectRoot(), "Builds", BuildFolderName);
                    Directory.CreateDirectory(folder);
                    File.WriteAllText(
                        Path.Combine(folder, "NO328_ROAD_CORRIDOR_BUILD_FAILURE.txt"),
                        exception + Environment.NewLine,
                        new UTF8Encoding(false));
                }
                catch
                {
                    // Preserve the original exception.
                }
                EditorApplication.Exit(2);
            }
        }

        private static void BuildWindows()
        {
            string sourceAbsolute = AssetAbsolute(SourceScene);
            string protectedAbsolute = AssetAbsolute(ProtectedProductionScene);
            string cleanAbsolute = AssetAbsolute(CleanProductionScene);
            string contractWorkspace = Path.GetFullPath(
                Path.Combine(ProjectRoot(), "..", ContractWorkspaceRelative));
            RequireFile(sourceAbsolute, "original source scene");
            RequireFile(protectedAbsolute, "protected production scene");
            RequireFile(cleanAbsolute, "clean production review scene");
            RequireFile(contractWorkspace, "road corridor contract");

            string sourceBefore = Sha256(sourceAbsolute);
            string protectedBefore = Sha256(protectedAbsolute);
            string cleanBefore = Sha256(cleanAbsolute);
            string contractHash = Sha256(contractWorkspace);
            CopyContractToStreamingAssets(contractWorkspace);
            BuildReviewScene(contractWorkspace);

            if (!EditorUserBuildSettings.SwitchActiveBuildTarget(
                    BuildTargetGroup.Standalone, BuildTarget.StandaloneWindows64))
                throw new InvalidOperationException("Unable to switch to Windows x86_64.");

            string outputDirectory = Path.Combine(ProjectRoot(), "Builds", BuildFolderName);
            Directory.CreateDirectory(outputDirectory);
            string executable = Path.Combine(outputDirectory, "StrategyDefenseNO328RoadCorridorReview.exe");
            Stopwatch timer = Stopwatch.StartNew();
            BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { ReviewScene },
                locationPathName = executable,
                target = BuildTarget.StandaloneWindows64,
                targetGroup = BuildTargetGroup.Standalone,
                options = BuildOptions.None
            });
            timer.Stop();
            if (report.summary.result != BuildResult.Succeeded)
                throw new InvalidOperationException("Road corridor review build failed: " + report.summary.result);

            string sourceAfter = Sha256(sourceAbsolute);
            string protectedAfter = Sha256(protectedAbsolute);
            string cleanAfter = Sha256(cleanAbsolute);
            if (!string.Equals(sourceBefore, sourceAfter, StringComparison.Ordinal))
                throw new InvalidDataException("Original source scene changed during route review build.");
            if (!string.Equals(protectedBefore, protectedAfter, StringComparison.Ordinal))
                throw new InvalidDataException("Protected production scene changed during route review build.");
            if (!string.Equals(cleanBefore, cleanAfter, StringComparison.Ordinal))
                throw new InvalidDataException("Clean production scene changed during route review build.");

            Scene scene = EditorSceneManager.OpenScene(ReviewScene, OpenSceneMode.Single);
            Transform environment = scene.GetRootGameObjects()
                .SelectMany(root => root.GetComponentsInChildren<Transform>(true))
                .FirstOrDefault(value => string.Equals(value.name, EnvironmentRootName, StringComparison.Ordinal));
            if (environment == null) throw new InvalidDataException("Preserved environment root missing in review scene.");
            Renderer[] renderers = environment.GetComponentsInChildren<Renderer>(true);
            int activeRenderers = renderers.Count(value => value.enabled && value.gameObject.activeInHierarchy);
            if (activeRenderers != renderers.Length)
                throw new InvalidDataException("Route review changed environment renderer visibility.");

            string launcher = WriteLauncher(outputDirectory, executable);
            string[] buildFiles = Directory.GetFiles(outputDirectory, "*", SearchOption.AllDirectories);
            var manifest = new BuildManifest
            {
                generatedAtUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                engineVersion = Application.unityVersion,
                sourceScene = SourceScene,
                sourceSceneSha256Before = sourceBefore,
                sourceSceneSha256After = sourceAfter,
                sourceSceneUnchanged = true,
                protectedProductionScene = ProtectedProductionScene,
                protectedProductionSceneSha256Before = protectedBefore,
                protectedProductionSceneSha256After = protectedAfter,
                protectedProductionSceneUnchanged = true,
                cleanProductionScene = CleanProductionScene,
                cleanProductionSceneSha256Before = cleanBefore,
                cleanProductionSceneSha256After = cleanAfter,
                cleanProductionSceneUnchanged = true,
                reviewScene = ReviewScene,
                contractWorkspacePath = contractWorkspace,
                contractAssetPath = ContractAsset,
                contractFileSha256 = contractHash,
                environmentRendererCount = renderers.Length,
                activeEnabledRendererCount = activeRenderers,
                permanentRouteGeometryCreated = false,
                gameplayConnectionState = "NOT_CONNECTED_ROUTE_REVIEW_ONLY",
                executable = executable,
                launcher = launcher,
                result = report.summary.result.ToString(),
                buildSeconds = timer.Elapsed.TotalSeconds,
                buildBytes = buildFiles.Sum(path => new FileInfo(path).Length),
                buildFileCount = buildFiles.Length,
                errors = report.summary.totalErrors,
                warnings = report.summary.totalWarnings,
                notes = "Built from the preserved clean production scene. No environment object, floor, road, obstacle, scale or material was added, moved or replaced."
            };
            WriteJson(Path.Combine(outputDirectory, "NO328_ROAD_CORRIDOR_BUILD.json"), manifest);
            Debug.Log("[NO328_ROAD_CORRIDOR_WINDOWS_READY] " + executable);
        }

        private static void CopyContractToStreamingAssets(string source)
        {
            string destination = AssetAbsolute(ContractAsset);
            Directory.CreateDirectory(Path.GetDirectoryName(destination) ?? throw new InvalidOperationException());
            File.Copy(source, destination, true);
            AssetDatabase.ImportAsset(ContractAsset, ImportAssetOptions.ForceUpdate);
        }

        private static void BuildReviewScene(string contractWorkspace)
        {
            if (AssetDatabase.LoadAssetAtPath<SceneAsset>(ReviewScene) != null)
                AssetDatabase.DeleteAsset(ReviewScene);
            if (!AssetDatabase.CopyAsset(CleanProductionScene, ReviewScene))
                throw new IOException("Unable to copy clean production scene to route review derivative.");
            AssetDatabase.Refresh();

            Scene scene = EditorSceneManager.OpenScene(ReviewScene, OpenSceneMode.Single);
            foreach (NO328OriginalEnvironmentReviewCapture oldCapture in Resources.FindObjectsOfTypeAll<NO328OriginalEnvironmentReviewCapture>())
            {
                if (oldCapture.gameObject.scene == scene)
                    UnityEngine.Object.DestroyImmediate(oldCapture.gameObject);
            }
            foreach (NO328RoadCorridorReviewCapture oldCapture in Resources.FindObjectsOfTypeAll<NO328RoadCorridorReviewCapture>())
            {
                if (oldCapture.gameObject.scene == scene)
                    UnityEngine.Object.DestroyImmediate(oldCapture.gameObject);
            }

            Camera[] cameras = scene.GetRootGameObjects()
                .SelectMany(root => root.GetComponentsInChildren<Camera>(true))
                .Where(value => value.enabled && value.gameObject.activeInHierarchy)
                .ToArray();
            Camera camera = cameras.FirstOrDefault(value => value.CompareTag("MainCamera"))
                            ?? cameras.FirstOrDefault(value => value.name.IndexOf("Main", StringComparison.OrdinalIgnoreCase) >= 0)
                            ?? cameras.FirstOrDefault();
            if (camera == null) throw new InvalidDataException("Clean production review camera missing.");
            var captureRoot = new GameObject("NO328 原道路路线校准审阅（不连接完整比赛）");
            var capture = captureRoot.AddComponent<NO328RoadCorridorReviewCapture>();
            capture.reviewCamera = camera;
            capture.chineseFont = AssetDatabase.LoadAssetAtPath<Font>(FontPath);
            if (capture.chineseFont == null) throw new FileNotFoundException("Chinese review font missing.", FontPath);
            capture.routeContractJson = File.ReadAllText(contractWorkspace, Encoding.UTF8);
            if (string.IsNullOrWhiteSpace(capture.routeContractJson))
                throw new InvalidDataException("Road corridor contract JSON is empty.");
            EditorSceneManager.MarkSceneDirty(scene);
            if (!EditorSceneManager.SaveScene(scene, ReviewScene))
                throw new IOException("Unable to save road corridor review scene.");
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ReviewScene, true) };
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
        }

        private static string WriteLauncher(string outputDirectory, string executable)
        {
            string launcher = Path.Combine(outputDirectory, "Start_NO328_ROAD_CORRIDOR_REVIEW.cmd");
            string evidence = Path.Combine(outputDirectory, "Evidence");
            string contents =
                "@echo off\r\n" +
                "setlocal\r\n" +
                "set \"HERE=%~dp0\"\r\n" +
                "if not exist \"%HERE%Evidence\" mkdir \"%HERE%Evidence\"\r\n" +
                "start \"\" /wait \"%HERE%" + Path.GetFileName(executable) + "\" " +
                "-screen-fullscreen 0 -screen-width 1280 -screen-height 720 " +
                "-roadCorridorEvidenceDir \"" + evidence + "\"\r\n" +
                "endlocal\r\n";
            File.WriteAllText(launcher, contents, Encoding.Default);
            return launcher;
        }

        private static string ProjectRoot()
        {
            return Directory.GetParent(Application.dataPath)?.FullName
                   ?? throw new InvalidOperationException("Project root unavailable.");
        }

        private static string AssetAbsolute(string assetPath)
        {
            if (!assetPath.StartsWith("Assets/", StringComparison.Ordinal))
                throw new ArgumentException("Expected an Assets-relative path.", nameof(assetPath));
            return Path.Combine(ProjectRoot(), assetPath.Replace('/', Path.DirectorySeparatorChar));
        }

        private static void RequireFile(string path, string label)
        {
            if (!File.Exists(path)) throw new FileNotFoundException(label + " is missing.", path);
        }

        private static string Sha256(string path)
        {
            using (SHA256 algorithm = SHA256.Create())
            using (FileStream stream = File.OpenRead(path))
                return string.Concat(algorithm.ComputeHash(stream).Select(value => value.ToString("x2")));
        }

        private static void WriteJson<T>(string path, T value)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path) ?? throw new InvalidOperationException());
            File.WriteAllText(path, JsonUtility.ToJson(value, true) + "\n", new UTF8Encoding(false));
        }
    }
}
