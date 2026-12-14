using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Profile;
using UnityEngine;

namespace StrategyDefense.ToonyPeopleProduction.Editor
{
    /// <summary>
    /// Builds the five V1 character-production evidence scenes for the official
    /// Tuanjie Mini Game / Weixin target. Gameplay and presentation code are not
    /// involved in this editor-only build adapter.
    /// </summary>
    public static class V1CharacterMiniGameBuilder
    {
        private const string GeneratedRoot = "Assets/StrategyDefense/V1Characters/Generated";
        private const string ScenesRoot = GeneratedRoot + "/Scenes";
        private const string ProfilePath = GeneratedRoot + "/Settings/V1_CHARACTER_WECHAT_BUILD_PROFILE.asset";

        private static readonly string[] ProductionScenePaths =
        {
            // Boot into the largest authored stress scene for the real WeChat
            // simulator pass. Its in-player controls can then switch the same
            // authored population between 20 / 50 / 100 without faking units.
            ScenesRoot + "/V1_CHARACTER_STRESS_100.unity",
            ScenesRoot + "/V1_CHARACTER_STRESS_20.unity",
            ScenesRoot + "/V1_CHARACTER_STRESS_50.unity",
            ScenesRoot + "/V1_CHARACTER_LINEUP.unity",
            ScenesRoot + "/V1_CHARACTER_BATTLE_TEST.unity"
        };

        [Serializable]
        private sealed class WeChatBuildEvidence
        {
            public string capturedAt;
            public string engineVersion;
            public string sdkPackage;
            public string target;
            public string orientation;
            public bool webgl2Requested;
            public int assetLoadType;
            public string[] scenes;
            public bool buildAttempted;
            public string result;
            public double buildSeconds;
            public bool validationPassed;
            public string[] validationErrors;
            public int fileCount;
            public long totalBytes;
            public int miniGameFileCount;
            public long miniGameBytes;
            public int wasmFileCount;
            public long wasmBytes;
            public int resourceFileCount;
            public long resourceBytes;
            public string[] wasmArtifacts;
            public string[] resourceArtifacts;
            public string gameJson;
            public string projectConfigJson;
            public string dataPackageDirectory;
            public string miniGameDirectory;
            public string outputPath;
            public string exception;
        }

        [MenuItem("Strategy Defense/V1 Characters/Build WeChat Mini Game")]
        public static void BuildWeChat()
        {
            string projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            string outputPath = Path.GetFullPath(Path.Combine(
                projectRoot,
                "Builds",
                "WeChat",
                "V1CharacterProduction"));
            string evidencePath = Path.GetFullPath(Path.Combine(
                projectRoot,
                "ProductionEvidence",
                "wechat_build.json"));

            var evidence = new WeChatBuildEvidence
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                sdkPackage = "com.qq.weixin.minigame@v0.1.32",
                target = "Mini Game / Weixin",
                orientation = "LandscapeLeft",
                webgl2Requested = true,
                assetLoadType = 1,
                scenes = (string[])ProductionScenePaths.Clone(),
                result = "NOT_RUN",
                validationErrors = Array.Empty<string>(),
                wasmArtifacts = Array.Empty<string>(),
                resourceArtifacts = Array.Empty<string>(),
                outputPath = outputPath
            };

            var buildTimer = new Stopwatch();
            try
            {
                EnsureWeChatSdkProjectBootstrap();
                ValidateProductionScenes();
                ConfigurePlayerAndScenes();
                RecreateDirectory(outputPath, projectRoot);

                BuildProfile profile = CreateBuildProfile(outputPath);
                evidence.buildAttempted = true;
                buildTimer.Start();
                BuildMiniGameError result = UnityEditor.BuildPipeline.BuildMiniGame(profile, BuildOptions.None);
                buildTimer.Stop();

                evidence.result = result.ToString();
                evidence.buildSeconds = buildTimer.Elapsed.TotalSeconds;
                PopulateOutputMetrics(evidence, outputPath);

                List<string> validationErrors = ValidateBuildOutput(evidence, outputPath);
                evidence.validationErrors = validationErrors.ToArray();
                evidence.validationPassed = result == BuildMiniGameError.Succeeded && validationErrors.Count == 0;
                WriteEvidence(evidencePath, evidence);

                if (result != BuildMiniGameError.Succeeded)
                {
                    throw new InvalidOperationException("Mini Game / Weixin build failed: " + result);
                }

                if (validationErrors.Count > 0)
                {
                    throw new InvalidDataException(
                        "Mini Game / Weixin build returned success but required output validation failed: " +
                        string.Join("; ", validationErrors));
                }

                UnityEngine.Debug.Log("V1 character WeChat build and artifact validation succeeded. Evidence: " + evidencePath);
            }
            catch (Exception exception)
            {
                if (buildTimer.IsRunning) buildTimer.Stop();
                evidence.buildSeconds = buildTimer.Elapsed.TotalSeconds;
                if (evidence.result == "NOT_RUN") evidence.result = "EXCEPTION";
                evidence.validationPassed = false;
                evidence.exception = exception.ToString();

                if (evidence.buildAttempted)
                {
                    PopulateOutputMetrics(evidence, outputPath);
                    if (evidence.validationErrors == null || evidence.validationErrors.Length == 0)
                    {
                        evidence.validationErrors = ValidateBuildOutput(evidence, outputPath).ToArray();
                    }
                }

                WriteEvidence(evidencePath, evidence);
                throw;
            }
        }

        private static void EnsureWeChatSdkProjectBootstrap()
        {
            // The official wx-editor assembly is only referenced for Mini Game
            // editor targets. Resolve it dynamically so this editor utility can
            // still compile when the same project is switched back to Windows.
            Type unityUtilType = AppDomain.CurrentDomain.GetAssemblies()
                .Select(assembly => assembly.GetType("WeChatWASM.UnityUtil", false))
                .FirstOrDefault(type => type != null);
            if (unityUtilType == null)
            {
                throw new InvalidOperationException(
                    "The official WeChat Mini Game editor SDK is not loaded for the active build target.");
            }

            var getEditorConf = unityUtilType.GetMethod(
                "GetEditorConf",
                System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static,
                null,
                Type.EmptyTypes,
                null);
            if (getEditorConf == null)
            {
                throw new MissingMethodException(unityUtilType.FullName, "GetEditorConf");
            }

            object config = getEditorConf.Invoke(null, null);
            AssetDatabase.SaveAssets();

            const string configPath = "Assets/WX-WASM-SDK-V2/Editor/MiniGameConfig.asset";
            if (config == null || AssetDatabase.LoadAssetAtPath<UnityEngine.Object>(configPath) == null)
            {
                throw new InvalidOperationException(
                    "Failed to initialize the official WeChat Mini Game project configuration at " + configPath);
            }
        }

        private static void ValidateProductionScenes()
        {
            string projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            string[] missingScenes = ProductionScenePaths
                .Where(scenePath => !File.Exists(Path.GetFullPath(Path.Combine(projectRoot, scenePath))))
                .ToArray();

            if (missingScenes.Length > 0)
            {
                throw new FileNotFoundException(
                    "Create the production assets and all five production scenes before the WeChat build. Missing: " +
                    string.Join(", ", missingScenes));
            }
        }

        private static void ConfigurePlayerAndScenes()
        {
            PlayerSettings.defaultInterfaceOrientation = UIOrientation.LandscapeLeft;
            PlayerSettings.allowedAutorotateToLandscapeLeft = true;
            PlayerSettings.allowedAutorotateToLandscapeRight = true;
            PlayerSettings.allowedAutorotateToPortrait = false;
            PlayerSettings.allowedAutorotateToPortraitUpsideDown = false;
            PlayerSettings.MiniGame.SetActiveSubplatform(MiniGameBuildSubtarget.WeChat, true);

            EditorBuildSettings.scenes = ProductionScenePaths
                .Select(scenePath => new EditorBuildSettingsScene(scenePath, true))
                .ToArray();
        }

        private static BuildProfile CreateBuildProfile(string outputPath)
        {
            EnsureAssetDirectory(Path.GetDirectoryName(ProfilePath).Replace('\\', '/'));
            if (AssetDatabase.LoadAssetAtPath<BuildProfile>(ProfilePath) != null)
            {
                AssetDatabase.DeleteAsset(ProfilePath);
            }

            BuildProfile profile = BuildProfile.CreateInstance(BuildTarget.MiniGame, MiniGameBuildSubtarget.WeChat);
            profile.name = "V1_CHARACTER_WECHAT_BUILD_PROFILE";
            profile.buildPath = outputPath;

            var serializedProfile = new SerializedObject(profile);
            SerializedProperty miniGameSettings = RequireProperty(serializedProfile, "m_MiniGameSettings");
            SerializedProperty projectConf = RequireRelativeProperty(miniGameSettings, "ProjectConf");
            RequireRelativeProperty(projectConf, "projectName").stringValue = "Strategy Defense V1 Character Production";
            RequireRelativeProperty(projectConf, "assetLoadType").intValue = 1;
            RequireRelativeProperty(projectConf, "relativeDST").stringValue = outputPath;
            RequireRelativeProperty(projectConf, "DST").stringValue = outputPath;
            RequireRelativeProperty(projectConf, "Orientation").enumValueIndex = 1;

            SerializedProperty compileOptions = RequireRelativeProperty(miniGameSettings, "CompileOptions");
            RequireRelativeProperty(compileOptions, "Webgl2").boolValue = true;
            RequireRelativeProperty(compileOptions, "autoAdaptScreen").boolValue = true;
            serializedProfile.ApplyModifiedPropertiesWithoutUndo();

            AssetDatabase.CreateAsset(profile, ProfilePath);
            AssetDatabase.SaveAssets();
            return profile;
        }

        private static List<string> ValidateBuildOutput(WeChatBuildEvidence evidence, string outputPath)
        {
            var errors = new List<string>();
            string miniGameDirectory = Path.Combine(outputPath, "minigame");
            string gameJson = Path.Combine(miniGameDirectory, "game.json");
            string projectConfigJson = Path.Combine(miniGameDirectory, "project.config.json");
            string dataPackageDirectory = Path.Combine(miniGameDirectory, "data-package");

            evidence.miniGameDirectory = miniGameDirectory;
            evidence.gameJson = gameJson;
            evidence.projectConfigJson = projectConfigJson;
            evidence.dataPackageDirectory = dataPackageDirectory;

            if (!Directory.Exists(miniGameDirectory))
            {
                errors.Add("Missing minigame import directory.");
                return errors;
            }

            string[] miniGameFiles = Directory.GetFiles(miniGameDirectory, "*", SearchOption.AllDirectories);
            if (!miniGameFiles.Any(path => path.EndsWith(".wasm.br", StringComparison.OrdinalIgnoreCase)))
            {
                errors.Add("Missing compressed .wasm.br runtime artifact.");
            }

            if (!Directory.Exists(dataPackageDirectory))
            {
                errors.Add("Missing data-package directory required by assetLoadType=1.");
            }
            else if (!GetDataPackagePayloadFiles(dataPackageDirectory).Any())
            {
                errors.Add("data-package exists but contains no resource payload other than its loader script.");
            }

            if (!File.Exists(gameJson))
            {
                errors.Add("Missing game.json.");
            }
            else
            {
                string compactGameJson = RemoveWhitespace(File.ReadAllText(gameJson));
                if (compactGameJson.IndexOf("\"deviceOrientation\":\"landscape\"", StringComparison.OrdinalIgnoreCase) < 0)
                {
                    errors.Add("game.json does not declare landscape orientation.");
                }
                if (compactGameJson.IndexOf("\"name\":\"data-package\"", StringComparison.OrdinalIgnoreCase) < 0)
                {
                    errors.Add("game.json does not register the data-package subpackage.");
                }
            }

            if (!File.Exists(projectConfigJson))
            {
                errors.Add("Missing project.config.json.");
            }
            else
            {
                string compactProjectConfig = RemoveWhitespace(File.ReadAllText(projectConfigJson));
                if (compactProjectConfig.IndexOf("\"compileType\":\"game\"", StringComparison.OrdinalIgnoreCase) < 0)
                {
                    errors.Add("project.config.json is not configured as a WeChat game project.");
                }
            }

            string generatedGameScript = Path.Combine(miniGameDirectory, "game.js");
            if (!File.Exists(generatedGameScript))
            {
                errors.Add("Missing generated game.js.");
            }
            else
            {
                string compactGameScript = RemoveWhitespace(File.ReadAllText(generatedGameScript));
                if (compactGameScript.IndexOf("loadDataPackageFromSubpackage:true", StringComparison.OrdinalIgnoreCase) < 0)
                {
                    errors.Add("Generated game.js does not confirm assetLoadType=1 data-package loading.");
                }
                if (compactGameScript.IndexOf("contextType:2", StringComparison.OrdinalIgnoreCase) < 0)
                {
                    errors.Add("Generated game.js does not confirm the requested WebGL2 context.");
                }
            }

            return errors;
        }

        private static void PopulateOutputMetrics(WeChatBuildEvidence evidence, string outputPath)
        {
            string[] allFiles = Directory.Exists(outputPath)
                ? Directory.GetFiles(outputPath, "*", SearchOption.AllDirectories)
                : Array.Empty<string>();
            string miniGameDirectory = Path.Combine(outputPath, "minigame");
            string[] miniGameFiles = Directory.Exists(miniGameDirectory)
                ? Directory.GetFiles(miniGameDirectory, "*", SearchOption.AllDirectories)
                : Array.Empty<string>();
            string[] wasmFiles = miniGameFiles
                .Where(path => path.EndsWith(".wasm.br", StringComparison.OrdinalIgnoreCase))
                .ToArray();
            string dataPackageDirectory = Path.Combine(miniGameDirectory, "data-package");
            string[] resourceFiles = Directory.Exists(dataPackageDirectory)
                ? GetDataPackagePayloadFiles(dataPackageDirectory)
                : Array.Empty<string>();

            evidence.fileCount = allFiles.Length;
            evidence.totalBytes = allFiles.Sum(path => new FileInfo(path).Length);
            evidence.miniGameFileCount = miniGameFiles.Length;
            evidence.miniGameBytes = miniGameFiles.Sum(path => new FileInfo(path).Length);
            evidence.wasmFileCount = wasmFiles.Length;
            evidence.wasmBytes = wasmFiles.Sum(path => new FileInfo(path).Length);
            evidence.resourceFileCount = resourceFiles.Length;
            evidence.resourceBytes = resourceFiles.Sum(path => new FileInfo(path).Length);
            evidence.wasmArtifacts = wasmFiles.Select(path => ToRelativePath(outputPath, path)).ToArray();
            evidence.resourceArtifacts = resourceFiles.Select(path => ToRelativePath(outputPath, path)).ToArray();
        }

        private static string[] GetDataPackagePayloadFiles(string dataPackageDirectory)
        {
            return Directory.GetFiles(dataPackageDirectory, "*", SearchOption.AllDirectories)
                .Where(path => !string.Equals(Path.GetFileName(path), "game.js", StringComparison.OrdinalIgnoreCase))
                .ToArray();
        }

        private static void WriteEvidence(string evidencePath, WeChatBuildEvidence evidence)
        {
            string evidenceDirectory = Path.GetDirectoryName(evidencePath);
            if (string.IsNullOrEmpty(evidenceDirectory))
            {
                throw new InvalidOperationException("Unable to resolve the ProductionEvidence directory.");
            }
            Directory.CreateDirectory(evidenceDirectory);
            File.WriteAllText(evidencePath, JsonUtility.ToJson(evidence, true));
        }

        private static void RecreateDirectory(string directory, string projectRoot)
        {
            string normalizedProjectRoot = Path.GetFullPath(projectRoot).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string normalizedDirectory = Path.GetFullPath(directory).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string requiredPrefix = normalizedProjectRoot + Path.DirectorySeparatorChar;
            if (!normalizedDirectory.StartsWith(requiredPrefix, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Refusing to clean a build path outside the production project: " + normalizedDirectory);
            }

            if (Directory.Exists(normalizedDirectory)) Directory.Delete(normalizedDirectory, true);
            Directory.CreateDirectory(normalizedDirectory);
        }

        private static void EnsureAssetDirectory(string assetPath)
        {
            string[] parts = assetPath.Split('/');
            string current = parts[0];
            for (int index = 1; index < parts.Length; index++)
            {
                string next = current + "/" + parts[index];
                if (!AssetDatabase.IsValidFolder(next)) AssetDatabase.CreateFolder(current, parts[index]);
                current = next;
            }
        }

        private static SerializedProperty RequireProperty(SerializedObject serializedObject, string propertyName)
        {
            SerializedProperty property = serializedObject.FindProperty(propertyName);
            if (property == null)
            {
                throw new InvalidOperationException("Official WeChat Mini Game build profile property is unavailable: " + propertyName);
            }
            return property;
        }

        private static SerializedProperty RequireRelativeProperty(SerializedProperty parent, string propertyName)
        {
            SerializedProperty property = parent.FindPropertyRelative(propertyName);
            if (property == null)
            {
                throw new InvalidOperationException("Official WeChat Mini Game setting is unavailable: " + propertyName);
            }
            return property;
        }

        private static string RemoveWhitespace(string value)
        {
            return new string(value.Where(character => !char.IsWhiteSpace(character)).ToArray());
        }

        private static string ToRelativePath(string root, string path)
        {
            string normalizedRoot = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string normalizedPath = Path.GetFullPath(path);
            if (!normalizedPath.StartsWith(normalizedRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            {
                return normalizedPath;
            }
            return normalizedPath.Substring(normalizedRoot.Length + 1).Replace('\\', '/');
        }
    }
}
