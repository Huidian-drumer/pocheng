using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using StrategyDefense.ToonyPeopleProduction;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace StrategyDefense.ToonyTinyBuildingAudit.Editor
{
    /// <summary>
    /// Builds isolated audit scenes from the licensed Toony Tiny RTS package.
    /// Source assets and frozen V1 character prefabs are read-only inputs; every
    /// authored material and scene is written beneath BuildingAudit/Generated.
    /// </summary>
    public static class ToonyTinyBuildingAuditBuilder
    {
        private const string SourceRoot = "Assets/ToonyTinyPeople/TT_RTS/TT_RTS_Standard";
        private const string BuildingRoot = SourceRoot + "/models/buildings";
        private const string ConstructionRoot = BuildingRoot + "/construction";
        private const string BuildingAnimationRoot = BuildingRoot + "/animation";
        private const string MachineModelRoot = SourceRoot + "/models/units/machines";
        private const string MachinePrefabRoot = SourceRoot + "/prefabs/machines";
        private const string MachineAnimationRoot = SourceRoot + "/animation/animation_machines";
        private const string BannerModelRoot = SourceRoot + "/models/extras/banners";
        private const string BannerPrefabRoot = SourceRoot + "/prefabs/banners";
        private const string FxPrefabRoot = SourceRoot + "/FX/FX_prefabs";
        private const string CharacterPrefabRoot = "Assets/StrategyDefense/V1Characters/Generated/Prefabs";
        private const string CharacterPipelinePath = "Assets/StrategyDefense/V1Characters/Generated/Settings/V1_CHARACTER_MOBILE_URP.asset";

        private const string GeneratedRoot = "Assets/StrategyDefense/BuildingAudit/Generated";
        private const string MaterialsRoot = GeneratedRoot + "/Materials";
        private const string ScenesRoot = GeneratedRoot + "/Scenes";
        private const string MainGateScenePath = ScenesRoot + "/MAIN_GATE_TEST.unity";
        private const string OverviewScenePath = ScenesRoot + "/TOONY_TINY_BUILDING_OVERVIEW.unity";
        private const string CGateScenePath = ScenesRoot + "/TOONY_C_GATE_VISUAL_TEST.unity";

        private static readonly Dictionary<string, Material> Materials = new Dictionary<string, Material>();
        private static readonly Dictionary<string, Material> ConvertedMaterials = new Dictionary<string, Material>();

        private static readonly string[] FinalBuildingNames =
        {
            "Archery", "Barracks", "BeastLair", "Blacksmith", "Castle", "Farm", "Granary", "House",
            "Keep", "Library", "LumberMill", "MageTower", "Market", "Stables", "Temple", "Tower_A",
            "Tower_B", "Tower_C", "TownHall", "Wall_A_1x1", "Wall_A_corner", "Wall_A_gate",
            "Wall_A_wall", "Wall_B_1x1", "Wall_B_corner", "Wall_B_gate", "Wall_B_wall", "Workshop"
        };

        private static readonly string[] ProductionCharacterNames =
        {
            "CHAR_Infantry_V1", "CHAR_Spearman_V1", "CHAR_Archer_V1", "CHAR_Shield_V1", "CHAR_General_V1"
        };

        [Serializable]
        private sealed class AssetAuditRow
        {
            public string category;
            public string assetPath;
            public string fbxName;
            public string prefabName;
            public string intendedUse;
            public string classification;
            public string classificationReason;
            public int gameObjectCount;
            public int rendererCount;
            public long triangles;
            public int materialCount;
            public string[] materials;
            public string[] textures;
            public string rig;
            public string[] animationClips;
            public int colliderCount;
            public int lodGroupCount;
            public string destructibleState;
            public string factionColorVersions;
            public Vector3 boundsSize;
        }

        [Serializable]
        private sealed class AssetAuditDocument
        {
            public string capturedAt;
            public string engineVersion;
            public string sourceRoot;
            public string sourceMutationPolicy;
            public int finalBuildingFbxCount;
            public int constructionFbxCount;
            public int gateAnimationFbxCount;
            public int machineModelFbxCount;
            public int machinePrefabCount;
            public int machineAnimationFbxCount;
            public int bannerModelFbxCount;
            public int bannerAnimationFbxCount;
            public int bannerPrefabCount;
            public int fxPrefabCount;
            public int totalAuditedRows;
            public List<AssetAuditRow> assets = new List<AssetAuditRow>();
            public string notes;
        }

        [Serializable]
        private sealed class DesktopBuildAudit
        {
            public string capturedAt;
            public string engineVersion;
            public string result;
            public double sceneSetupSeconds;
            public double buildSeconds;
            public long buildReportBytes;
            public long directoryBytes;
            public int fileCount;
            public int errors;
            public int warnings;
            public string executable;
        }

        private sealed class GateAssembly
        {
            public GameObject gate;
            public GameObject leftWall;
            public GameObject rightWall;
            public GameObject leftTower;
            public GameObject rightTower;
            public List<GameObject> all = new List<GameObject>();
            public float wallTop;
            public float gateFrontZ;
        }

        [MenuItem("Strategy Defense/Building Audit/Create Audit Assets And Scenes")]
        public static void CreateAuditAssetsAndScenes()
        {
            BuildAuditAssetsAndScenes();
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
        }

        [MenuItem("Strategy Defense/Building Audit/Build Desktop Evidence Player")]
        public static void BuildDesktopEvidencePlayer()
        {
            if (!EditorUserBuildSettings.SwitchActiveBuildTarget(BuildTargetGroup.Standalone, BuildTarget.StandaloneWindows64))
            {
                throw new InvalidOperationException("Unable to switch building audit to Windows Standalone.");
            }

            Stopwatch total = Stopwatch.StartNew();
            BuildAuditAssetsAndScenes();
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            double setupSeconds = total.Elapsed.TotalSeconds;

            string outputDirectory = Path.GetFullPath(Path.Combine(
                Application.dataPath,
                "..",
                "Builds",
                "Windows",
                "ToonyTinyBuildingAudit"));
            Directory.CreateDirectory(outputDirectory);
            string executable = Path.Combine(outputDirectory, "ToonyTinyBuildingAudit.exe");
            Stopwatch buildTimer = Stopwatch.StartNew();
            BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = GetScenePaths(),
                locationPathName = executable,
                target = BuildTarget.StandaloneWindows64,
                targetGroup = BuildTargetGroup.Standalone,
                options = BuildOptions.Development
            });
            buildTimer.Stop();

            string[] files = Directory.Exists(outputDirectory)
                ? Directory.GetFiles(outputDirectory, "*", SearchOption.AllDirectories)
                : Array.Empty<string>();
            var audit = new DesktopBuildAudit
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                result = report.summary.result.ToString(),
                sceneSetupSeconds = setupSeconds,
                buildSeconds = buildTimer.Elapsed.TotalSeconds,
                buildReportBytes = (long)report.summary.totalSize,
                directoryBytes = files.Sum(path => new FileInfo(path).Length),
                fileCount = files.Length,
                errors = report.summary.totalErrors,
                warnings = report.summary.totalWarnings,
                executable = executable
            };
            File.WriteAllText(
                Path.Combine(GetEvidenceDirectory(), "TOONY_TINY_BUILDING_DESKTOP_BUILD.json"),
                JsonUtility.ToJson(audit, true));

            if (report.summary.result != BuildResult.Succeeded)
            {
                throw new InvalidOperationException(
                    "Toony Tiny building audit build failed: " + report.summary.result +
                    "; errors=" + report.summary.totalErrors);
            }
        }

        private static void BuildAuditAssetsAndScenes()
        {
            ValidateInputs();
            ResetGeneratedAssets();
            ConfigureProject();
            CreateMaterials();
            WriteAssetAudit();
            CreateMainGateScene();
            CreateOverviewScene();
            CreateCGateScene();
            EditorBuildSettings.scenes = GetScenePaths()
                .Select(path => new EditorBuildSettingsScene(path, true))
                .ToArray();
            AssetDatabase.SaveAssets();
        }

        private static void ValidateInputs()
        {
            foreach (string required in new[]
            {
                BuildingRoot + "/Wall_A_gate.FBX",
                BuildingRoot + "/Wall_A_wall.FBX",
                BuildingRoot + "/Tower_A.FBX",
                MachinePrefabRoot + "/TT_Ram_lvl2.prefab",
                MachinePrefabRoot + "/TT_Ballista_lvl2.prefab",
                CharacterPrefabRoot + "/CHAR_Infantry_V1.prefab",
                CharacterPrefabRoot + "/CHAR_General_V1.prefab",
                CharacterPipelinePath
            })
            {
                if (AssetDatabase.LoadMainAssetAtPath(required) == null)
                {
                    throw new FileNotFoundException("Missing required audit input", required);
                }
            }
        }

        private static void ResetGeneratedAssets()
        {
            if (AssetDatabase.IsValidFolder(GeneratedRoot)) AssetDatabase.DeleteAsset(GeneratedRoot);
            EnsureAssetFolder("Assets/StrategyDefense/BuildingAudit");
            EnsureAssetFolder(GeneratedRoot);
            EnsureAssetFolder(MaterialsRoot);
            EnsureAssetFolder(ScenesRoot);
            Materials.Clear();
            ConvertedMaterials.Clear();
        }

        private static void ConfigureProject()
        {
            PlayerSettings.companyName = "Strategy Defense";
            PlayerSettings.productName = "Strategy Defense Toony Tiny Building Audit";
            PlayerSettings.colorSpace = ColorSpace.Linear;
            PlayerSettings.defaultScreenWidth = 1600;
            PlayerSettings.defaultScreenHeight = 900;
            PlayerSettings.fullScreenMode = FullScreenMode.Windowed;
            PlayerSettings.runInBackground = true;
            PlayerSettings.resizableWindow = true;
            PlayerSettings.usePlayerLog = true;
            QualitySettings.vSyncCount = 0;
            QualitySettings.shadowDistance = 55f;
            QualitySettings.shadowCascades = 2;
            QualitySettings.antiAliasing = 2;

            RenderPipelineAsset pipeline = AssetDatabase.LoadAssetAtPath<RenderPipelineAsset>(CharacterPipelinePath);
            if (pipeline == null) throw new InvalidOperationException("Frozen V1 URP asset is unavailable.");
            GraphicsSettings.defaultRenderPipeline = pipeline;
            QualitySettings.renderPipeline = pipeline;
            GraphicsSettings.useScriptableRenderPipelineBatching = true;
        }

        private static void CreateMaterials()
        {
            Materials["BuildingNeutral"] = CreateTexturedMaterial(
                "MAT_Audit_Building_Neutral",
                SourceRoot + "/models/materials/color/Buildings/textures/TT_RTS_Buildings_tan.tga",
                Color.white,
                0.08f);
            Materials["BuildingBlue"] = CreateTexturedMaterial(
                "MAT_Audit_Building_BlueAccent",
                SourceRoot + "/models/materials/color/Buildings/textures/TT_RTS_Buildings_blue.tga",
                Color.white,
                0.08f);
            Materials["BuildingRed"] = CreateTexturedMaterial(
                "MAT_Audit_Building_RedAccent",
                SourceRoot + "/models/materials/color/Buildings/textures/TT_RTS_Buildings_red.tga",
                Color.white,
                0.08f);
            Materials["BannerBlue"] = CreateTexturedMaterial(
                "MAT_Audit_Banner_Blue",
                SourceRoot + "/models/extras/banners/materials/colors/TT_RTS_Banner_Blue_A.tga",
                Color.white,
                0.04f);
            Materials["BannerRed"] = CreateTexturedMaterial(
                "MAT_Audit_Banner_Red",
                SourceRoot + "/models/extras/banners/materials/colors/TT_RTS_Banner_Red.tga",
                Color.white,
                0.04f);
            Materials["SiegeBlue"] = CreateTexturedMaterial(
                "MAT_Audit_Siege_BlueAccent",
                SourceRoot + "/models/materials/color/Units/Textures/TT_RTS_Units_blue.tga",
                Color.white,
                0.04f);
            Materials["SiegeRed"] = CreateTexturedMaterial(
                "MAT_Audit_Siege_RedAccent",
                SourceRoot + "/models/materials/color/Units/Textures/TT_RTS_Units_red.tga",
                Color.white,
                0.04f);
            Materials["Grass"] = CreateColorMaterial("MAT_Audit_Grass", new Color(0.39f, 0.66f, 0.31f), 0.03f);
            Materials["GrassDark"] = CreateColorMaterial("MAT_Audit_GrassDark", new Color(0.25f, 0.48f, 0.20f), 0.03f);
            Materials["Earth"] = CreateColorMaterial("MAT_Audit_Earth", new Color(0.64f, 0.45f, 0.25f), 0.04f);
            Materials["Stone"] = CreateColorMaterial("MAT_Audit_Stone", new Color(0.57f, 0.59f, 0.60f), 0.08f);
        }

        private static Material CreateTexturedMaterial(string name, string texturePath, Color color, float smoothness)
        {
            Texture2D texture = AssetDatabase.LoadAssetAtPath<Texture2D>(texturePath);
            if (texture == null) throw new FileNotFoundException("Missing Toony Tiny atlas", texturePath);
            Material material = CreateUrpMaterial(name, color, smoothness);
            if (material.HasProperty("_BaseMap")) material.SetTexture("_BaseMap", texture);
            if (material.HasProperty("_MainTex")) material.SetTexture("_MainTex", texture);
            return material;
        }

        private static Material CreateColorMaterial(string name, Color color, float smoothness)
        {
            return CreateUrpMaterial(name, color, smoothness);
        }

        private static Material CreateUrpMaterial(string name, Color color, float smoothness)
        {
            Shader shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null) throw new InvalidOperationException("URP Lit shader is unavailable.");
            var material = new Material(shader)
            {
                name = name,
                enableInstancing = true
            };
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", color);
            if (material.HasProperty("_Color")) material.SetColor("_Color", color);
            if (material.HasProperty("_Metallic")) material.SetFloat("_Metallic", 0f);
            if (material.HasProperty("_Smoothness")) material.SetFloat("_Smoothness", smoothness);
            AssetDatabase.CreateAsset(material, MaterialsRoot + "/" + name + ".mat");
            return material;
        }

        private static Scene CreateEmptyScene(string name, out GameObject root)
        {
            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            scene.name = name;
            root = new GameObject(name);
            ConfigureLighting(root.transform);
            return scene;
        }

        private static void CreateMainGateScene()
        {
            Scene scene = CreateEmptyScene("MAIN_GATE_TEST", out GameObject root);
            BuildGround(root.transform, 42f, 30f, 3f);
            GateAssembly assembly = CreateGateAssembly(root.transform, 8f, true);

            var units = new List<UnitPresentation>();
            for (int index = 0; index < ProductionCharacterNames.Length; index++)
            {
                float x = (index - 2) * 2.2f;
                units.Add(InstantiateUnit(ProductionCharacterNames[index], root.transform, new Vector3(x, 0f, -1.5f), true, 0f));
            }

            UnitPresentation leftArcher = InstantiateUnit("CHAR_Archer_V1", root.transform,
                new Vector3(assembly.leftWall.transform.position.x, assembly.wallTop, 8f), false, 180f);
            UnitPresentation rightArcher = InstantiateUnit("CHAR_Archer_V1", root.transform,
                new Vector3(assembly.rightWall.transform.position.x, assembly.wallTop, 8f), false, 180f);
            units.Add(leftArcher);
            units.Add(rightArcher);

            AddBanner(root.transform, assembly.leftTower.transform.position + new Vector3(0f, GetBounds(assembly.leftTower).size.y, 0f), false);
            AddBanner(root.transform, assembly.rightTower.transform.position + new Vector3(0f, GetBounds(assembly.rightTower).size.y, 0f), false);

            Camera camera = BuildCamera(root.transform, new Vector3(6.2f, 23.5f, -16.5f), new Vector3(0f, 3.2f, 7.0f), 12.8f);
            AddCapture(root, camera, BuildingAuditCaptureMode.MainGate, units, Array.Empty<GameObject>(), assembly.all,
                new BuildingAuditShot
                {
                    fileName = "01_TOONY_CASTLE_GATE.png",
                    cameraPosition = new Vector3(6.2f, 23.5f, -16.5f),
                    cameraTarget = new Vector3(0f, 3.2f, 7.0f),
                    orthographicSize = 12.8f,
                    width = 1600,
                    height = 900
                });
            EditorSceneManager.SaveScene(scene, MainGateScenePath);
        }

        private static void CreateOverviewScene()
        {
            Scene scene = CreateEmptyScene("TOONY_TINY_BUILDING_OVERVIEW", out GameObject root);
            BuildGround(root.transform, 104f, 80f, 5f);
            var buildings = new List<GameObject>();
            var siege = new List<GameObject>();
            var units = new List<UnitPresentation>();

            for (int index = 0; index < FinalBuildingNames.Length; index++)
            {
                int column = index % 7;
                int row = index / 7;
                Vector3 position = new Vector3(-36f + column * 11.5f, 0f, -23f + row * 12.5f);
                GameObject building = InstantiateModel(BuildingRoot + "/" + FinalBuildingNames[index] + ".FBX", root.transform,
                    "Final_" + FinalBuildingNames[index], position, Quaternion.Euler(0f, 180f, 0f), Materials["BuildingNeutral"]);
                buildings.Add(building);
            }

            string[] constructionSamples =
            {
                "Barracks_0", "Barracks_1", "Castle_0", "Castle_1", "House_0", "House_1",
                "Tower_A_0", "Tower_A_1", "Wall_A_gate_0", "Wall_A_gate_1"
            };
            for (int index = 0; index < constructionSamples.Length; index++)
            {
                Vector3 position = new Vector3(-39f + index * 8.3f, 0f, 31f);
                GameObject stage = InstantiateModel(ConstructionRoot + "/" + constructionSamples[index] + ".FBX", root.transform,
                    "Construction_" + constructionSamples[index], position, Quaternion.Euler(0f, 180f, 0f), Materials["BuildingNeutral"]);
                buildings.Add(stage);
            }

            CreateBox("SiegeDisplayGround", root.transform, new Vector3(72f, -0.35f, -5f),
                new Vector3(36f, 0.7f, 44f), Materials["GrassDark"]);
            string[] machineTypes = { "Ballista", "Catapult", "Ram" };
            for (int type = 0; type < machineTypes.Length; type++)
            {
                for (int level = 1; level <= 3; level++)
                {
                    Vector3 position = new Vector3(72f + (level - 2) * 8f, 0f, -16f + type * 11f);
                    GameObject machine = InstantiatePrefab(
                        MachinePrefabRoot + "/TT_" + machineTypes[type] + "_lvl" + level + ".prefab",
                        root.transform,
                        machineTypes[type] + "_Level_" + level,
                        position,
                        Quaternion.Euler(0f, 180f, 0f));
                    ConvertInstanceMaterials(machine, false);
                    PlaceOnSurface(machine, position);
                    SetStaticRecursively(machine);
                    siege.Add(machine);
                }
            }

            string[] bannerNames = { "TT_Banner_Blue_A", "TT_Banner_Blue_B", "TT_Banner_Red", "TT_Banner_White" };
            for (int index = 0; index < bannerNames.Length; index++)
            {
                bool blue = index < 2;
                GameObject banner = InstantiatePrefab(BannerPrefabRoot + "/" + bannerNames[index] + ".prefab", root.transform,
                    bannerNames[index], new Vector3(28f + index * 5f, 0f, 29f), Quaternion.identity);
                ApplyMaterial(banner, blue ? Materials["BannerBlue"] : Materials["BannerRed"]);
            }

            string[] fxNames =
            {
                "FX_Blood", "FX_Building_burning_small", "FX_Building_burning",
                "FX_Building_Destroyed_mid", "FX_machine_destroyed"
            };
            for (int index = 0; index < fxNames.Length; index++)
            {
                GameObject fx = InstantiatePrefab(FxPrefabRoot + "/" + fxNames[index] + ".prefab", root.transform,
                    fxNames[index], new Vector3(31f + index * 5f, 0f, 38f), Quaternion.identity);
                ConvertInstanceMaterials(fx, true);
            }

            units.Add(InstantiateUnit("CHAR_Infantry_V1", root.transform, new Vector3(-33f, 0f, -29f), true, 0f));
            units.Add(InstantiateUnit("CHAR_Spearman_V1", root.transform, new Vector3(-29f, 0f, -29f), true, 0f));
            units.Add(InstantiateUnit("CHAR_Archer_V1", root.transform, new Vector3(32f, 0f, -27f), false, 180f));
            units.Add(InstantiateUnit("CHAR_General_V1", root.transform, new Vector3(38f, 0f, -27f), false, 180f));

            Camera camera = BuildCamera(root.transform, new Vector3(14f, 58f, -51f), new Vector3(0f, 2f, 4f), 39f);
            AddCapture(root, camera, BuildingAuditCaptureMode.Overview, units, siege, buildings,
                new BuildingAuditShot
                {
                    fileName = "02_TOONY_SIEGE_LINEUP.png",
                    cameraPosition = new Vector3(80f, 25f, -30f),
                    cameraTarget = new Vector3(72f, 1.5f, -5f),
                    orthographicSize = 15f,
                    width = 1600,
                    height = 900
                },
                new BuildingAuditShot
                {
                    fileName = "03_TOONY_BUILDING_OVERVIEW.png",
                    cameraPosition = new Vector3(14f, 58f, -51f),
                    cameraTarget = new Vector3(0f, 2f, 4f),
                    orthographicSize = 39f,
                    width = 1600,
                    height = 900
                },
                new BuildingAuditShot
                {
                    fileName = "04_TOONY_BUILDING_CLOSE.png",
                    cameraPosition = new Vector3(6f, 27f, -20f),
                    cameraTarget = new Vector3(0f, 3f, 6f),
                    orthographicSize = 15.5f,
                    width = 1600,
                    height = 900
                });
            EditorSceneManager.SaveScene(scene, OverviewScenePath);
        }

        private static void CreateCGateScene()
        {
            Scene scene = CreateEmptyScene("TOONY_C_GATE_VISUAL_TEST", out GameObject root);
            BuildGround(root.transform, 48f, 46f, 3f);
            CreateBox("SiegeRoad", root.transform, new Vector3(0f, 0.015f, -1f), new Vector3(8f, 0.08f, 30f), Materials["Earth"]);
            GateAssembly assembly = CreateGateAssembly(root.transform, 11f, true);
            var buildings = new List<GameObject>(assembly.all);

            GameObject keep = InstantiateModel(BuildingRoot + "/Keep.FBX", root.transform, "InnerKeep",
                new Vector3(0f, 0f, 20f), Quaternion.Euler(0f, 180f, 0f), Materials["BuildingNeutral"]);
            buildings.Add(keep);

            var units = new List<UnitPresentation>();
            string[] blueRoles =
            {
                "CHAR_Infantry_V1", "CHAR_Spearman_V1", "CHAR_Shield_V1", "CHAR_Archer_V1", "CHAR_Infantry_V1",
                "CHAR_General_V1", "CHAR_Spearman_V1", "CHAR_Shield_V1", "CHAR_Archer_V1", "CHAR_Infantry_V1", "CHAR_Spearman_V1"
            };
            for (int index = 0; index < blueRoles.Length; index++)
            {
                int row = index / 6;
                int column = index % 6;
                Vector3 position = new Vector3((column - 2.5f) * 2.2f, 0f, -10f + row * 2.7f);
                units.Add(InstantiateUnit(blueRoles[index], root.transform, position, true, 0f));
            }

            string[] redRoles =
            {
                "CHAR_Archer_V1", "CHAR_Spearman_V1", "CHAR_Archer_V1",
                "CHAR_Shield_V1", "CHAR_Archer_V1", "CHAR_Spearman_V1",
                "CHAR_Infantry_V1", "CHAR_General_V1", "CHAR_Shield_V1"
            };
            float[] wallXs =
            {
                assembly.leftWall.transform.position.x - 1.6f,
                assembly.leftWall.transform.position.x,
                assembly.leftWall.transform.position.x + 1.6f,
                assembly.rightWall.transform.position.x - 1.6f,
                assembly.rightWall.transform.position.x,
                assembly.rightWall.transform.position.x + 1.6f
            };
            for (int index = 0; index < 6; index++)
            {
                units.Add(InstantiateUnit(redRoles[index], root.transform,
                    new Vector3(wallXs[index], assembly.wallTop, 11f), false, 180f));
            }
            for (int index = 0; index < 3; index++)
            {
                units.Add(InstantiateUnit(redRoles[6 + index], root.transform,
                    new Vector3((index - 1) * 2.4f, 0f, 16f), false, 180f));
            }

            GameObject ram = InstantiatePrefab(MachinePrefabRoot + "/TT_Ram_lvl2.prefab", root.transform, "Blue_Ram_Level_2",
                new Vector3(0f, 0f, 0.5f), Quaternion.identity);
            ApplyMaterial(ram, Materials["SiegeBlue"]);
            PlaceOnSurface(ram, new Vector3(0f, 0f, 0.5f));
            GameObject rightOuterWall = assembly.all[assembly.all.Count - 1];
            Bounds rightOuterBounds = GetBounds(rightOuterWall);
            Vector3 ballistaPosition = new Vector3(
                rightOuterBounds.center.x,
                rightOuterBounds.max.y - 0.15f,
                rightOuterBounds.center.z);
            GameObject ballista = InstantiatePrefab(MachinePrefabRoot + "/TT_Ballista_lvl2.prefab", root.transform, "Red_Ballista_Level_2",
                ballistaPosition, Quaternion.Euler(0f, 180f, 0f));
            ApplyMaterial(ballista, Materials["SiegeRed"]);
            PlaceOnSurface(ballista, ballistaPosition);
            var siege = new List<GameObject> { ram, ballista };

            AddBanner(root.transform, new Vector3(-8.5f, 0f, -12f), true);
            AddBanner(root.transform, assembly.leftTower.transform.position + new Vector3(0f, GetBounds(assembly.leftTower).size.y, 0f), false);
            AddBanner(root.transform, assembly.rightTower.transform.position + new Vector3(0f, GetBounds(assembly.rightTower).size.y, 0f), false);

            Camera camera = BuildCamera(root.transform, new Vector3(9f, 33f, -32f), new Vector3(0f, 2.5f, 3f), 19f);
            AddCapture(root, camera, BuildingAuditCaptureMode.CGate, units, siege, buildings,
                new BuildingAuditShot
                {
                    fileName = "05_TOONY_C_GATE_OVERVIEW.png",
                    cameraPosition = new Vector3(9f, 33f, -32f),
                    cameraTarget = new Vector3(0f, 2.5f, 3f),
                    orthographicSize = 19f,
                    width = 1600,
                    height = 900
                },
                new BuildingAuditShot
                {
                    fileName = "06_TOONY_C_GATE_CLOSE.png",
                    cameraPosition = new Vector3(5.5f, 22f, -10f),
                    cameraTarget = new Vector3(0f, 3.6f, 9f),
                    orthographicSize = 11.3f,
                    width = 1600,
                    height = 900
                },
                new BuildingAuditShot
                {
                    fileName = "07_TOONY_C_GATE_MOBILE_1280x720.png",
                    cameraPosition = new Vector3(9f, 33f, -32f),
                    cameraTarget = new Vector3(0f, 2.5f, 3f),
                    orthographicSize = 19.5f,
                    width = 1280,
                    height = 720
                });
            EditorSceneManager.SaveScene(scene, CGateScenePath);
        }

        private static GateAssembly CreateGateAssembly(Transform parent, float z, bool outerWalls)
        {
            var result = new GateAssembly();
            Quaternion wallRotation = Quaternion.Euler(0f, 90f, 0f);
            result.gate = InstantiateModel(BuildingRoot + "/Wall_A_gate.FBX", parent, "MainGate", new Vector3(0f, 0f, z),
                wallRotation, Materials["BuildingNeutral"]);
            float gateWidth = GetBounds(result.gate).size.x;

            result.leftWall = InstantiateModel(BuildingRoot + "/Wall_A_wall.FBX", parent, "LeftWall", Vector3.zero,
                wallRotation, Materials["BuildingNeutral"]);
            result.rightWall = InstantiateModel(BuildingRoot + "/Wall_A_wall.FBX", parent, "RightWall", Vector3.zero,
                wallRotation, Materials["BuildingNeutral"]);
            float wallWidth = Mathf.Max(GetBounds(result.leftWall).size.x, 0.1f);
            float wallX = gateWidth * 0.5f + wallWidth * 0.5f - 0.18f;
            PlaceOnSurface(result.leftWall, new Vector3(-wallX, 0f, z));
            PlaceOnSurface(result.rightWall, new Vector3(wallX, 0f, z));

            result.leftTower = InstantiateModel(BuildingRoot + "/Tower_A.FBX", parent, "LeftGateTower", Vector3.zero,
                Quaternion.identity, Materials["BuildingNeutral"]);
            result.rightTower = InstantiateModel(BuildingRoot + "/Tower_A.FBX", parent, "RightGateTower", Vector3.zero,
                Quaternion.identity, Materials["BuildingNeutral"]);
            float towerWidth = Mathf.Max(GetBounds(result.leftTower).size.x, 0.1f);
            float towerX = gateWidth * 0.5f + wallWidth + towerWidth * 0.48f - 0.25f;
            PlaceOnSurface(result.leftTower, new Vector3(-towerX, 0f, z));
            PlaceOnSurface(result.rightTower, new Vector3(towerX, 0f, z));

            result.all.AddRange(new[] { result.gate, result.leftWall, result.rightWall, result.leftTower, result.rightTower });
            if (outerWalls)
            {
                GameObject leftOuter = InstantiateModel(BuildingRoot + "/Wall_A_wall.FBX", parent, "LeftOuterWall", Vector3.zero,
                    wallRotation, Materials["BuildingNeutral"]);
                GameObject rightOuter = InstantiateModel(BuildingRoot + "/Wall_A_wall.FBX", parent, "RightOuterWall", Vector3.zero,
                    wallRotation, Materials["BuildingNeutral"]);
                PlaceOnSurface(leftOuter, new Vector3(-towerX - towerWidth * 0.5f - wallWidth * 0.5f + 0.15f, 0f, z));
                PlaceOnSurface(rightOuter, new Vector3(towerX + towerWidth * 0.5f + wallWidth * 0.5f - 0.15f, 0f, z));
                result.all.Add(leftOuter);
                result.all.Add(rightOuter);
            }
            result.wallTop = Mathf.Min(GetBounds(result.leftWall).max.y, GetBounds(result.rightWall).max.y) - 0.78f;
            result.gateFrontZ = z;
            foreach (GameObject item in result.all) SetStaticRecursively(item);
            return result;
        }

        private static UnitPresentation InstantiateUnit(string prefabName, Transform parent, Vector3 position, bool blue, float yaw)
        {
            GameObject instance = InstantiatePrefab(CharacterPrefabRoot + "/" + prefabName + ".prefab", parent, prefabName,
                position, Quaternion.Euler(0f, yaw, 0f));
            PlaceOnSurface(instance, position);
            UnitPresentation presentation = instance.GetComponent<UnitPresentation>();
            if (presentation == null) presentation = instance.GetComponentInChildren<UnitPresentation>(true);
            if (presentation == null) throw new InvalidOperationException(prefabName + " has no UnitPresentation.");
            presentation.SetFaction(blue ? FactionVisual.Blue : FactionVisual.Red);
            presentation.SetAutomaticDistanceUpdates(false);
            return presentation;
        }

        private static GameObject AddBanner(Transform parent, Vector3 position, bool blue)
        {
            string name = blue ? "TT_Banner_Blue_A" : "TT_Banner_Red";
            GameObject banner = InstantiatePrefab(BannerPrefabRoot + "/" + name + ".prefab", parent, name, position, Quaternion.identity);
            ApplyMaterial(banner, blue ? Materials["BannerBlue"] : Materials["BannerRed"]);
            PlaceOnSurface(banner, position);
            return banner;
        }

        private static GameObject InstantiateModel(
            string assetPath,
            Transform parent,
            string name,
            Vector3 position,
            Quaternion rotation,
            Material material)
        {
            GameObject instance = InstantiatePrefab(assetPath, parent, name, position, rotation);
            ApplyMaterial(instance, material);
            PlaceOnSurface(instance, position);
            SetStaticRecursively(instance);
            return instance;
        }

        private static GameObject InstantiatePrefab(
            string assetPath,
            Transform parent,
            string name,
            Vector3 position,
            Quaternion rotation)
        {
            GameObject source = AssetDatabase.LoadAssetAtPath<GameObject>(assetPath);
            if (source == null) throw new FileNotFoundException("Missing GameObject asset", assetPath);
            GameObject instance = PrefabUtility.InstantiatePrefab(source, parent) as GameObject;
            if (instance == null) instance = UnityEngine.Object.Instantiate(source, parent);
            instance.name = name;
            instance.transform.position = position;
            instance.transform.rotation = rotation;
            return instance;
        }

        private static void ApplyMaterial(GameObject root, Material material)
        {
            foreach (Renderer renderer in root.GetComponentsInChildren<Renderer>(true))
            {
                int slots = Mathf.Max(1, renderer.sharedMaterials.Length);
                renderer.sharedMaterials = Enumerable.Repeat(material, slots).ToArray();
                renderer.shadowCastingMode = ShadowCastingMode.On;
                renderer.receiveShadows = true;
            }
        }

        private static void ConvertInstanceMaterials(GameObject root, bool particle)
        {
            foreach (Renderer renderer in root.GetComponentsInChildren<Renderer>(true))
            {
                Material[] converted = renderer.sharedMaterials
                    .Select(material => GetOrCreateConvertedMaterial(material, particle || renderer is ParticleSystemRenderer))
                    .ToArray();
                if (converted.Length > 0) renderer.sharedMaterials = converted;
            }
        }

        private static Material GetOrCreateConvertedMaterial(Material source, bool particle)
        {
            if (source == null) return Materials["BuildingNeutral"];
            string sourcePath = AssetDatabase.GetAssetPath(source);
            string key = sourcePath + "|" + particle;
            if (ConvertedMaterials.TryGetValue(key, out Material existing)) return existing;

            Shader shader = Shader.Find(particle
                ? "Universal Render Pipeline/Particles/Unlit"
                : "Universal Render Pipeline/Lit");
            if (shader == null) shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (shader == null) return Materials["BuildingNeutral"];

            var result = new Material(shader)
            {
                name = "MAT_Audit_Converted_" + SafeAssetName(source.name) + (particle ? "_Particle" : string.Empty),
                enableInstancing = !particle
            };
            Color color = source.HasProperty("_Color") ? source.color : Color.white;
            if (result.HasProperty("_BaseColor")) result.SetColor("_BaseColor", color);
            if (result.HasProperty("_Color")) result.SetColor("_Color", color);
            Texture texture = source.mainTexture;
            if (texture != null)
            {
                if (result.HasProperty("_BaseMap")) result.SetTexture("_BaseMap", texture);
                if (result.HasProperty("_MainTex")) result.SetTexture("_MainTex", texture);
            }
            string path = MaterialsRoot + "/" + result.name + ".mat";
            int suffix = 1;
            while (AssetDatabase.LoadMainAssetAtPath(path) != null)
            {
                path = MaterialsRoot + "/" + result.name + "_" + suffix++ + ".mat";
            }
            AssetDatabase.CreateAsset(result, path);
            ConvertedMaterials[key] = result;
            return result;
        }

        private static void PlaceOnSurface(GameObject item, Vector3 requestedPosition)
        {
            item.transform.position = requestedPosition;
            Bounds bounds = GetBounds(item);
            item.transform.position += Vector3.up * (requestedPosition.y - bounds.min.y);
        }

        private static Bounds GetBounds(GameObject root)
        {
            Renderer[] renderers = root.GetComponentsInChildren<Renderer>(true);
            if (renderers.Length == 0) return new Bounds(root.transform.position, Vector3.one * 0.1f);
            Bounds bounds = renderers[0].bounds;
            for (int index = 1; index < renderers.Length; index++) bounds.Encapsulate(renderers[index].bounds);
            return bounds;
        }

        private static void BuildGround(Transform root, float width, float depth, float centerZ)
        {
            CreateBox("GrassField", root, new Vector3(0f, -0.35f, centerZ), new Vector3(width, 0.7f, depth), Materials["Grass"]);
            CreateBox("GrassInner", root, new Vector3(0f, 0.005f, centerZ), new Vector3(width - 2f, 0.06f, depth - 2f), Materials["GrassDark"]);
        }

        private static void ConfigureLighting(Transform root)
        {
            RenderSettings.skybox = null;
            RenderSettings.ambientMode = AmbientMode.Flat;
            RenderSettings.ambientLight = new Color(0.68f, 0.75f, 0.72f);
            RenderSettings.fog = false;

            GameObject lightObject = new GameObject("Main Directional Light");
            lightObject.transform.SetParent(root);
            lightObject.transform.rotation = Quaternion.Euler(48f, -32f, 0f);
            Light light = lightObject.AddComponent<Light>();
            light.type = LightType.Directional;
            light.color = new Color(1f, 0.94f, 0.82f);
            light.intensity = 1.2f;
            light.shadows = LightShadows.Soft;
            light.shadowStrength = 0.68f;
            light.shadowBias = 0.06f;
            light.shadowNormalBias = 0.3f;
        }

        private static Camera BuildCamera(Transform root, Vector3 position, Vector3 target, float size)
        {
            GameObject cameraObject = new GameObject("Main Camera");
            cameraObject.tag = "MainCamera";
            cameraObject.transform.SetParent(root);
            cameraObject.transform.position = position;
            cameraObject.transform.LookAt(target);
            Camera camera = cameraObject.AddComponent<Camera>();
            camera.orthographic = true;
            camera.orthographicSize = size;
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = new Color(0.60f, 0.78f, 0.91f);
            camera.nearClipPlane = 0.1f;
            camera.farClipPlane = 180f;
            camera.allowHDR = false;
            camera.allowMSAA = true;
            return camera;
        }

        private static GameObject CreateBox(string name, Transform parent, Vector3 position, Vector3 scale, Material material)
        {
            GameObject item = GameObject.CreatePrimitive(PrimitiveType.Cube);
            item.name = name;
            item.transform.SetParent(parent);
            item.transform.position = position;
            item.transform.localScale = scale;
            item.GetComponent<Renderer>().sharedMaterial = material;
            Collider collider = item.GetComponent<Collider>();
            if (collider != null) UnityEngine.Object.DestroyImmediate(collider);
            SetStaticRecursively(item);
            return item;
        }

        private static void AddCapture(
            GameObject root,
            Camera camera,
            BuildingAuditCaptureMode mode,
            IEnumerable<UnitPresentation> units,
            IEnumerable<GameObject> siege,
            IEnumerable<GameObject> buildings,
            params BuildingAuditShot[] shots)
        {
            BuildingAuditEvidenceCapture capture = root.AddComponent<BuildingAuditEvidenceCapture>();
            capture.captureMode = mode;
            capture.captureCamera = camera;
            capture.outputDirectory = GetEvidenceDirectory();
            capture.units = units.Where(unit => unit != null).ToArray();
            capture.siegeObjects = siege.Where(item => item != null).ToArray();
            capture.buildingObjects = buildings.Where(item => item != null).ToArray();
            capture.shots = shots;
            capture.warmupFrames = 120;
            capture.sampleFrames = 240;
        }

        private static void SetStaticRecursively(GameObject root)
        {
            foreach (Transform item in root.GetComponentsInChildren<Transform>(true))
            {
                GameObjectUtility.SetStaticEditorFlags(item.gameObject, StaticEditorFlags.BatchingStatic);
            }
        }

        private static void WriteAssetAudit()
        {
            var document = new AssetAuditDocument
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                sourceRoot = SourceRoot,
                sourceMutationPolicy = "READ_ONLY_SOURCE_PACKAGE__GENERATED_URP_COPIES_ONLY",
                notes = "Triangles are unique renderer mesh index counts per asset. Source FBX/prefab assets were inspected in place but not modified. Destructible fields distinguish supplied visual states from wired gameplay destruction."
            };

            List<string> finalBuildings = EnumerateFiles(BuildingRoot, "*.FBX", SearchOption.TopDirectoryOnly);
            List<string> construction = EnumerateFiles(ConstructionRoot, "*.FBX", SearchOption.TopDirectoryOnly);
            List<string> gateAnimations = EnumerateFiles(BuildingAnimationRoot, "*.FBX", SearchOption.AllDirectories);
            List<string> machineModels = EnumerateFiles(MachineModelRoot, "*.FBX", SearchOption.TopDirectoryOnly);
            List<string> machinePrefabs = EnumerateFiles(MachinePrefabRoot, "*.prefab", SearchOption.TopDirectoryOnly);
            List<string> machineAnimations = EnumerateFiles(MachineAnimationRoot, "*.FBX", SearchOption.AllDirectories);
            List<string> bannerModels = EnumerateFiles(BannerModelRoot, "*.FBX", SearchOption.TopDirectoryOnly);
            List<string> bannerAnimations = EnumerateFiles(BannerModelRoot + "/animation", "*.FBX", SearchOption.TopDirectoryOnly);
            List<string> bannerPrefabs = EnumerateFiles(BannerPrefabRoot, "*.prefab", SearchOption.TopDirectoryOnly);
            List<string> fxPrefabs = EnumerateFiles(FxPrefabRoot, "*.prefab", SearchOption.TopDirectoryOnly);

            document.finalBuildingFbxCount = finalBuildings.Count;
            document.constructionFbxCount = construction.Count;
            document.gateAnimationFbxCount = gateAnimations.Count;
            document.machineModelFbxCount = machineModels.Count;
            document.machinePrefabCount = machinePrefabs.Count;
            document.machineAnimationFbxCount = machineAnimations.Count;
            document.bannerModelFbxCount = bannerModels.Count;
            document.bannerAnimationFbxCount = bannerAnimations.Count;
            document.bannerPrefabCount = bannerPrefabs.Count;
            document.fxPrefabCount = fxPrefabs.Count;

            AddAuditRows(document.assets, "Buildings", finalBuildings);
            AddAuditRows(document.assets, "Construction", construction);
            AddAuditRows(document.assets, "GateAnimation", gateAnimations);
            AddAuditRows(document.assets, "SiegeModel", machineModels);
            AddAuditRows(document.assets, "SiegePrefab", machinePrefabs);
            AddAuditRows(document.assets, "SiegeAnimation", machineAnimations);
            AddAuditRows(document.assets, "BannerModel", bannerModels);
            AddAuditRows(document.assets, "BannerAnimation", bannerAnimations);
            AddAuditRows(document.assets, "BannerPrefab", bannerPrefabs);
            AddAuditRows(document.assets, "FXPrefab", fxPrefabs);
            document.totalAuditedRows = document.assets.Count;

            File.WriteAllText(
                Path.Combine(GetEvidenceDirectory(), "TOONY_TINY_BUILDING_ASSET_AUDIT.json"),
                JsonUtility.ToJson(document, true));
        }

        private static void AddAuditRows(ICollection<AssetAuditRow> destination, string category, IEnumerable<string> paths)
        {
            foreach (string path in paths.OrderBy(value => value, StringComparer.OrdinalIgnoreCase))
            {
                destination.Add(InspectAsset(category, path));
            }
        }

        private static AssetAuditRow InspectAsset(string category, string path)
        {
            GameObject asset = AssetDatabase.LoadAssetAtPath<GameObject>(path);
            Renderer[] renderers = asset != null ? asset.GetComponentsInChildren<Renderer>(true) : Array.Empty<Renderer>();
            Material[] materials = renderers
                .SelectMany(renderer => renderer.sharedMaterials ?? Array.Empty<Material>())
                .Where(material => material != null)
                .Distinct()
                .ToArray();
            Texture[] textures = materials
                .SelectMany(material => material.GetTexturePropertyNames().Select(material.GetTexture))
                .Where(texture => texture != null)
                .Distinct()
                .ToArray();
            Mesh[] meshes = renderers
                .Select(GetRendererMesh)
                .Where(mesh => mesh != null)
                .Distinct()
                .ToArray();
            long triangles = 0;
            foreach (Mesh mesh in meshes)
            {
                for (int subMesh = 0; subMesh < mesh.subMeshCount; subMesh++) triangles += (long)mesh.GetIndexCount(subMesh) / 3L;
            }

            ModelImporter importer = AssetImporter.GetAtPath(path) as ModelImporter;
            AnimationClip[] clips = AssetDatabase.LoadAllAssetsAtPath(path)
                .OfType<AnimationClip>()
                .Where(clip => !clip.name.StartsWith("__preview__", StringComparison.OrdinalIgnoreCase))
                .ToArray();
            string fileName = Path.GetFileNameWithoutExtension(path);
            string classification = Classify(category, fileName, out string reason);
            var row = new AssetAuditRow
            {
                category = category,
                assetPath = path,
                fbxName = path.EndsWith(".FBX", StringComparison.OrdinalIgnoreCase) ? Path.GetFileName(path) : "NONE",
                prefabName = path.EndsWith(".prefab", StringComparison.OrdinalIgnoreCase) ? Path.GetFileName(path) : FindRelatedPrefab(category, fileName),
                intendedUse = DescribeUse(category, fileName),
                classification = classification,
                classificationReason = reason,
                gameObjectCount = asset != null ? asset.GetComponentsInChildren<Transform>(true).Length : 0,
                rendererCount = renderers.Length,
                triangles = triangles,
                materialCount = materials.Length,
                materials = materials.Select(material => material.name).OrderBy(value => value).ToArray(),
                textures = textures.Select(texture => texture.name).OrderBy(value => value).ToArray(),
                rig = importer != null ? importer.animationType.ToString() : DescribePrefabRig(asset),
                animationClips = clips.Select(clip => clip.name).OrderBy(value => value).ToArray(),
                colliderCount = asset != null ? asset.GetComponentsInChildren<Collider>(true).Length : 0,
                lodGroupCount = asset != null ? asset.GetComponentsInChildren<LODGroup>(true).Length : 0,
                destructibleState = DescribeDestructibleState(category, fileName, clips),
                factionColorVersions = DescribeFactionVersions(category),
                boundsSize = GetAssetBoundsSize(asset)
            };
            return row;
        }

        private static string Classify(string category, string name, out string reason)
        {
            if (category == "Buildings")
            {
                if (name == "BeastLair" || name == "MageTower")
                {
                    reason = "Fantasy silhouette conflicts with the grounded medieval siege baseline.";
                    return "D";
                }
                if (name.StartsWith("Wall_", StringComparison.Ordinal) || name.StartsWith("Tower_", StringComparison.Ordinal) ||
                    name == "Castle" || name == "Keep" || name == "TownHall")
                {
                    reason = "Core castle vocabulary is useful but requires gate/walkway/collision and repetition work.";
                    return "B";
                }
                if (name == "Library" || name == "Temple" || name == "Market")
                {
                    reason = "Useful as inner-city/background massing; too generic or theme-specific for a key objective.";
                    return "C";
                }
                reason = "Readable same-pack support building suitable for V1 with generated URP material copies.";
                return "A";
            }
            if (category == "Construction")
            {
                reason = "Supplied staged construction mesh; useful as construction visual after gameplay wiring.";
                return "A";
            }
            if (category == "GateAnimation")
            {
                reason = "Required gate open/close state exists but needs a generated controller and gameplay integration.";
                return "B";
            }
            if (category.StartsWith("Siege", StringComparison.Ordinal))
            {
                reason = category == "SiegePrefab"
                    ? "Strong same-pack siege silhouette, but formal use still requires Collider/LOD/controller integration."
                    : "Supports the packaged siege prefab and its animation vocabulary.";
                return "B";
            }
            if (category.StartsWith("Banner", StringComparison.Ordinal))
            {
                reason = "Direct faction readability asset with supplied color variants.";
                return "A";
            }
            if (category == "FXPrefab")
            {
                reason = name == "FX_Blood"
                    ? "Optional combat accent only; not an environment baseline requirement."
                    : "Useful destruction/burning visual after non-destructive URP material conversion.";
                return name == "FX_Blood" ? "C" : "A";
            }
            reason = "Requires contextual review.";
            return "C";
        }

        private static string DescribeUse(string category, string name)
        {
            if (category == "Construction") return "Construction stage for " + name.Replace("_0", string.Empty).Replace("_1", string.Empty);
            if (category == "GateAnimation") return "Wall gate open/close/idle animation";
            if (category == "SiegeModel") return "Shared siege model: " + name;
            if (category == "SiegePrefab") return "Deployable siege machine variant: " + name;
            if (category == "SiegeAnimation") return "Siege machine motion/damage/death clip: " + name;
            if (category == "BannerModel" || category == "BannerPrefab" || category == "BannerAnimation") return "Faction banner visual: " + name;
            if (category == "FXPrefab") return "Combat/building destruction FX: " + name;
            if (name.StartsWith("Wall_", StringComparison.Ordinal)) return "Modular wall/gate/corner";
            if (name.StartsWith("Tower_", StringComparison.Ordinal)) return "Castle tower";
            if (name == "Barracks" || name == "Archery" || name == "Stables" || name == "Workshop") return "Military production/support building";
            if (name == "House" || name == "Farm" || name == "Granary" || name == "LumberMill" || name == "Market") return "Civilian/supply building";
            if (name == "Castle" || name == "Keep" || name == "TownHall") return "Inner-city landmark/fortification";
            return "Environment building";
        }

        private static string DescribeDestructibleState(string category, string name, IEnumerable<AnimationClip> clips)
        {
            string[] clipNames = clips.Select(clip => clip.name).ToArray();
            if (clipNames.Any(clip => clip.IndexOf("death", StringComparison.OrdinalIgnoreCase) >= 0 || clip.IndexOf("damage", StringComparison.OrdinalIgnoreCase) >= 0))
                return "SUPPLIED_DAMAGE_OR_DEATH_ANIMATION__NOT_GAMEPLAY_WIRED";
            if (category == "Construction") return "CONSTRUCTION_STAGE_ONLY__NO_DESTRUCTION_COMPONENT";
            if (category == "FXPrefab" && (name.IndexOf("Destroyed", StringComparison.OrdinalIgnoreCase) >= 0 || name.IndexOf("destroyed", StringComparison.OrdinalIgnoreCase) >= 0))
                return "DESTRUCTION_FX_ONLY";
            return "NONE_SUPPLIED";
        }

        private static string DescribeFactionVersions(string category)
        {
            if (category.StartsWith("Banner", StringComparison.Ordinal)) return "12 banner color prefabs/material variants";
            if (category == "Buildings" || category == "Construction")
                return "12 building atlas color variants; audit uses neutral tan";
            if (category.StartsWith("Siege", StringComparison.Ordinal))
                return "12 unit atlas color variants; overview preserves packaged variants and C Gate uses blue/red accent atlases";
            return "NONE";
        }

        private static string FindRelatedPrefab(string category, string fileName)
        {
            if (category == "SiegeModel")
            {
                string shortName = fileName.Replace("TT_RTS_", string.Empty);
                string[] matches = AssetDatabase.FindAssets("TT_" + shortName + "_lvl t:Prefab", new[] { MachinePrefabRoot });
                if (matches.Length > 0) return string.Join(", ", matches.Select(guid => Path.GetFileName(AssetDatabase.GUIDToAssetPath(guid))));
            }
            return "NONE";
        }

        private static string DescribePrefabRig(GameObject asset)
        {
            if (asset == null) return "NONE";
            Animator animator = asset.GetComponentInChildren<Animator>(true);
            if (animator == null) return "NONE";
            return animator.avatar != null && animator.avatar.isHuman ? "Humanoid" : "Animator_Generic_or_Unassigned";
        }

        private static Vector3 GetAssetBoundsSize(GameObject asset)
        {
            if (asset == null) return Vector3.zero;
            Renderer[] renderers = asset.GetComponentsInChildren<Renderer>(true);
            if (renderers.Length == 0) return Vector3.zero;
            Bounds bounds = renderers[0].bounds;
            for (int index = 1; index < renderers.Length; index++) bounds.Encapsulate(renderers[index].bounds);
            return bounds.size;
        }

        private static Mesh GetRendererMesh(Renderer renderer)
        {
            if (renderer is SkinnedMeshRenderer skinned) return skinned.sharedMesh;
            MeshFilter filter = renderer.GetComponent<MeshFilter>();
            return filter != null ? filter.sharedMesh : null;
        }

        private static List<string> EnumerateFiles(string assetFolder, string pattern, SearchOption searchOption)
        {
            string fullFolder = Path.GetFullPath(Path.Combine(Application.dataPath, "..", assetFolder));
            if (!Directory.Exists(fullFolder)) return new List<string>();
            string projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            return Directory.GetFiles(fullFolder, pattern, searchOption)
                .Select(path => path.Replace('\\', '/'))
                .Select(path => "Assets" + path.Substring(projectRoot.Replace('\\', '/').Length + "/Assets".Length))
                .ToList();
        }

        private static string[] GetScenePaths()
        {
            return new[] { MainGateScenePath, OverviewScenePath, CGateScenePath };
        }

        private static string GetEvidenceDirectory()
        {
            string directory = Path.GetFullPath(Path.Combine(
                Application.dataPath,
                "..",
                "..",
                "docs",
                "reports",
                "evidence",
                "toony-tiny-building-asset-audit"));
            Directory.CreateDirectory(directory);
            return directory;
        }

        private static void EnsureAssetFolder(string path)
        {
            if (AssetDatabase.IsValidFolder(path)) return;
            string parent = Path.GetDirectoryName(path).Replace('\\', '/');
            string name = Path.GetFileName(path);
            EnsureAssetFolder(parent);
            AssetDatabase.CreateFolder(parent, name);
        }

        private static string SafeAssetName(string value)
        {
            char[] invalid = Path.GetInvalidFileNameChars();
            foreach (char character in invalid) value = value.Replace(character, '_');
            return value.Replace(' ', '_');
        }
    }
}
