using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Profile;
using UnityEngine;

namespace StrategyDefense.G45.Editor
{
    /// <summary>
    /// G45-only Weixin build adapter. It deliberately references just the
    /// production village scene and never invokes the frozen character builders.
    /// </summary>
    public static class G45MiniGameBuilder
    {
        private const string ScenePath =
            "Assets/StrategyDefense/G45/Generated/Scenes/MAP01_FRONTIER_VILLAGE_PRODUCTION.unity";
        private const string ProfilePath =
            "Assets/StrategyDefense/G45/Generated/Settings/G45_WECHAT_BUILD_PROFILE.asset";

        [Serializable]
        private sealed class Evidence
        {
            public string capturedAt;
            public string engineVersion;
            public string sdkPackage;
            public string target;
            public string orientation;
            public string scene;
            public bool attempted;
            public string result;
            public double buildSeconds;
            public bool validationPassed;
            public string[] validationErrors = Array.Empty<string>();
            public int fileCount;
            public long totalBytes;
            public int miniGameFileCount;
            public long miniGameBytes;
            public int wasmFileCount;
            public long wasmBytes;
            public int resourceFileCount;
            public long resourceBytes;
            public string miniGameDirectory;
            public string outputPath;
            public string exception;
        }

        [MenuItem("Strategy Defense/G45/Build WeChat Mini Game")]
        public static void BuildWeChat()
        {
            string projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            string outputPath = Path.Combine(projectRoot, "Builds", "WeChat", "G45FrontierVillage");
            string evidencePath = Path.Combine(projectRoot, "ProductionEvidence", "g45_wechat_build.json");
            var evidence = new Evidence
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                sdkPackage = "com.qq.weixin.minigame@v0.1.32",
                target = "Mini Game / Weixin",
                orientation = "LandscapeLeft",
                scene = ScenePath,
                result = "NOT_RUN",
                outputPath = outputPath
            };
            var timer = new Stopwatch();
            try
            {
                ValidateScene(projectRoot);
                ConfigurePlayer();
                // Selecting the installed Weixin subplatform is what loads the
                // official SDK editor assembly in a project last built for
                // Standalone. Bootstrap only after that target selection.
                BootstrapSdk();
                RecreateDirectory(outputPath, projectRoot);
                BuildProfile profile = CreateProfile(outputPath);
                evidence.attempted = true;
                timer.Start();
                BuildMiniGameError result = UnityEditor.BuildPipeline.BuildMiniGame(profile, BuildOptions.None);
                timer.Stop();
                evidence.result = result.ToString();
                evidence.buildSeconds = timer.Elapsed.TotalSeconds;
                PopulateMetrics(evidence, outputPath);
                var errors = ValidateOutput(outputPath);
                evidence.validationErrors = errors.ToArray();
                evidence.validationPassed = result == BuildMiniGameError.Succeeded && errors.Count == 0;
                WriteEvidence(evidencePath, evidence);
                if (!evidence.validationPassed)
                    throw new InvalidDataException("G45 Weixin build validation failed: " + string.Join("; ", errors));
                UnityEngine.Debug.Log("[G45_WECHAT_BUILD_PASS] " + outputPath);
            }
            catch (Exception exception)
            {
                if (timer.IsRunning) timer.Stop();
                evidence.buildSeconds = timer.Elapsed.TotalSeconds;
                if (evidence.result == "NOT_RUN") evidence.result = "EXCEPTION";
                evidence.validationPassed = false;
                evidence.exception = exception.ToString();
                if (evidence.attempted) PopulateMetrics(evidence, outputPath);
                WriteEvidence(evidencePath, evidence);
                throw;
            }
        }

        private static void BootstrapSdk()
        {
            Type utility = AppDomain.CurrentDomain.GetAssemblies()
                .Select(assembly => assembly.GetType("WeChatWASM.UnityUtil", false))
                .FirstOrDefault(type => type != null);
            if (utility == null)
            {
                // The official precompiled editor helper is not referenced by
                // this adapter at compile time, so a cold batch-mode domain may
                // leave it unloaded even though the package is installed. Load
                // that exact package DLL rather than copying or replacing SDK
                // code in Assets.
                string packageCache = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "Library", "PackageCache"));
                string editorAssembly = Directory.Exists(packageCache)
                    ? Directory.GetFiles(packageCache, "wx-editor.dll", SearchOption.AllDirectories)
                        .FirstOrDefault(path => path.IndexOf("com.qq.weixin.minigame@", StringComparison.OrdinalIgnoreCase) >= 0)
                    : null;
                if (!string.IsNullOrEmpty(editorAssembly))
                {
                    try
                    {
                        utility = System.Reflection.Assembly.LoadFrom(editorAssembly)
                            .GetType("WeChatWASM.UnityUtil", false);
                    }
                    catch (Exception exception)
                    {
                        UnityEngine.Debug.LogWarning("[G45_WECHAT_SDK_LOAD_FAILED] " + exception.Message);
                    }
                }
            }
            if (utility == null)
                throw new InvalidOperationException("The installed official WeChat Mini Game SDK is not loaded.");
            var method = utility.GetMethod("GetEditorConf",
                System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static,
                null, Type.EmptyTypes, null);
            if (method == null) throw new MissingMethodException(utility.FullName, "GetEditorConf");
            object value = method.Invoke(null, null);
            AssetDatabase.SaveAssets();
            const string config = "Assets/WX-WASM-SDK-V2/Editor/MiniGameConfig.asset";
            if (value == null || AssetDatabase.LoadAssetAtPath<UnityEngine.Object>(config) == null)
                throw new InvalidOperationException("WeChat Mini Game configuration was not initialized: " + config);
        }

        private static void ValidateScene(string projectRoot)
        {
            if (!File.Exists(Path.Combine(projectRoot, ScenePath)))
                throw new FileNotFoundException("Create the G45 production scene first.", ScenePath);
        }

        private static void ConfigurePlayer()
        {
            PlayerSettings.defaultInterfaceOrientation = UIOrientation.LandscapeLeft;
            // The simulator-side presentation bridge is loopback-only. This does
            // not authorize arbitrary external endpoints; the runtime client is
            // still hard-coded to 127.0.0.1.
            PlayerSettings.insecureHttpOption = InsecureHttpOption.AlwaysAllowed;
            PlayerSettings.allowedAutorotateToLandscapeLeft = true;
            PlayerSettings.allowedAutorotateToLandscapeRight = true;
            PlayerSettings.allowedAutorotateToPortrait = false;
            PlayerSettings.allowedAutorotateToPortraitUpsideDown = false;
            PlayerSettings.MiniGame.SetActiveSubplatform(MiniGameBuildSubtarget.WeChat, true);
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ScenePath, true) };
        }

        private static BuildProfile CreateProfile(string outputPath)
        {
            EnsureAssetDirectory(Path.GetDirectoryName(ProfilePath).Replace('\\', '/'));
            if (AssetDatabase.LoadAssetAtPath<BuildProfile>(ProfilePath) != null)
                AssetDatabase.DeleteAsset(ProfilePath);
            BuildProfile profile = BuildProfile.CreateInstance(BuildTarget.MiniGame, MiniGameBuildSubtarget.WeChat);
            profile.name = "G45_WECHAT_BUILD_PROFILE";
            profile.buildPath = outputPath;
            var serialized = new SerializedObject(profile);
            SerializedProperty settings = Require(serialized, "m_MiniGameSettings");
            SerializedProperty project = Require(settings, "ProjectConf");
            Require(project, "projectName").stringValue = "Strategy Defense G45 Frontier Village";
            Require(project, "assetLoadType").intValue = 1;
            Require(project, "relativeDST").stringValue = outputPath;
            Require(project, "DST").stringValue = outputPath;
            Require(project, "Orientation").enumValueIndex = 1;
            SerializedProperty compile = Require(settings, "CompileOptions");
            Require(compile, "Webgl2").boolValue = true;
            Require(compile, "autoAdaptScreen").boolValue = true;
            serialized.ApplyModifiedPropertiesWithoutUndo();
            AssetDatabase.CreateAsset(profile, ProfilePath);
            AssetDatabase.SaveAssets();
            return profile;
        }

        private static List<string> ValidateOutput(string outputPath)
        {
            var errors = new List<string>();
            string mini = Path.Combine(outputPath, "minigame");
            string package = Path.Combine(mini, "data-package");
            if (!Directory.Exists(mini)) return new List<string> { "Missing minigame import directory." };
            string[] files = Directory.GetFiles(mini, "*", SearchOption.AllDirectories);
            if (!files.Any(path => path.EndsWith(".wasm.br", StringComparison.OrdinalIgnoreCase)))
                errors.Add("Missing compressed WASM runtime.");
            if (!File.Exists(Path.Combine(mini, "game.json"))) errors.Add("Missing game.json.");
            if (!File.Exists(Path.Combine(mini, "project.config.json"))) errors.Add("Missing project.config.json.");
            if (!Directory.Exists(package) || !PayloadFiles(package).Any()) errors.Add("Missing data-package payload.");
            return errors;
        }

        private static void PopulateMetrics(Evidence evidence, string outputPath)
        {
            string mini = Path.Combine(outputPath, "minigame");
            string package = Path.Combine(mini, "data-package");
            string[] all = Directory.Exists(outputPath) ? Directory.GetFiles(outputPath, "*", SearchOption.AllDirectories) : Array.Empty<string>();
            string[] miniFiles = Directory.Exists(mini) ? Directory.GetFiles(mini, "*", SearchOption.AllDirectories) : Array.Empty<string>();
            string[] wasm = miniFiles.Where(path => path.EndsWith(".wasm.br", StringComparison.OrdinalIgnoreCase)).ToArray();
            string[] resource = Directory.Exists(package) ? PayloadFiles(package) : Array.Empty<string>();
            evidence.fileCount = all.Length;
            evidence.totalBytes = all.Sum(path => new FileInfo(path).Length);
            evidence.miniGameFileCount = miniFiles.Length;
            evidence.miniGameBytes = miniFiles.Sum(path => new FileInfo(path).Length);
            evidence.wasmFileCount = wasm.Length;
            evidence.wasmBytes = wasm.Sum(path => new FileInfo(path).Length);
            evidence.resourceFileCount = resource.Length;
            evidence.resourceBytes = resource.Sum(path => new FileInfo(path).Length);
            evidence.miniGameDirectory = mini;
        }

        private static string[] PayloadFiles(string package)
        {
            return Directory.GetFiles(package, "*", SearchOption.AllDirectories)
                .Where(path => !string.Equals(Path.GetFileName(path), "game.js", StringComparison.OrdinalIgnoreCase))
                .ToArray();
        }

        private static void RecreateDirectory(string directory, string projectRoot)
        {
            string root = Path.GetFullPath(projectRoot).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string target = Path.GetFullPath(directory).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            if (!target.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Refusing to clean outside the G45 project: " + target);
            if (Directory.Exists(target)) Directory.Delete(target, true);
            Directory.CreateDirectory(target);
        }

        private static void EnsureAssetDirectory(string path)
        {
            string[] parts = path.Split('/');
            string current = parts[0];
            for (int i = 1; i < parts.Length; i++)
            {
                string next = current + "/" + parts[i];
                if (!AssetDatabase.IsValidFolder(next)) AssetDatabase.CreateFolder(current, parts[i]);
                current = next;
            }
        }

        private static SerializedProperty Require(SerializedObject owner, string name)
        {
            SerializedProperty property = owner.FindProperty(name);
            if (property == null) throw new InvalidOperationException("Missing official Mini Game setting: " + name);
            return property;
        }

        private static SerializedProperty Require(SerializedProperty owner, string name)
        {
            SerializedProperty property = owner.FindPropertyRelative(name);
            if (property == null) throw new InvalidOperationException("Missing official Mini Game setting: " + name);
            return property;
        }

        private static void WriteEvidence(string path, Evidence evidence)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllText(path, JsonUtility.ToJson(evidence, true));
        }
    }
}
