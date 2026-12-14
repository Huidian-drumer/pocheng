using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using UnityEditor;
using UnityEditor.Animations;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.SceneManagement;

namespace StrategyDefense.ToonyPeopleProduction.Editor
{
    /// <summary>
    /// Builds the isolated, reproducible V1 ToonyPeople character-production output.
    /// Source package assets are treated as inputs. All authored assets live below
    /// Assets/StrategyDefense/V1Characters/Generated.
    /// </summary>
    public static class V1CharacterProductionBuilder
    {
        private const string SourceRoot = "Assets/ToonyTinyPeople/TT_RTS/TT_RTS_Standard";
        private const string SourcePrefabRoot = SourceRoot + "/prefabs";
        private const string InfantryAnimationRoot = SourceRoot + "/animation/animation_infantry";
        private const string CavalryAnimationRoot = SourceRoot + "/animation/animation_cavalry";
        private const string CharacterModelPath = SourceRoot + "/models/units/TT_RTS_Characters_customizable.FBX";
        private const string CavalryModelPath = SourceRoot + "/models/units/TT_RTS_Cavalry_customizable.FBX";
        private const string UnitTextureRoot = SourceRoot + "/models/materials/color/Units/Textures";

        private const string GeneratedRoot = "Assets/StrategyDefense/V1Characters/Generated";
        private const string MaterialsRoot = GeneratedRoot + "/Materials";
        private const string ControllersRoot = GeneratedRoot + "/Controllers";
        private const string MeshesRoot = GeneratedRoot + "/Meshes";
        private const string PrefabsRoot = GeneratedRoot + "/Prefabs";
        private const string ScenesRoot = GeneratedRoot + "/Scenes";
        private const string SettingsRoot = GeneratedRoot + "/Settings";

        private const string LineupScenePath = ScenesRoot + "/V1_CHARACTER_LINEUP.unity";
        private const string BattleScenePath = ScenesRoot + "/V1_CHARACTER_BATTLE_TEST.unity";
        private const string Stress20ScenePath = ScenesRoot + "/V1_CHARACTER_STRESS_20.unity";
        private const string Stress50ScenePath = ScenesRoot + "/V1_CHARACTER_STRESS_50.unity";
        private const string Stress100ScenePath = ScenesRoot + "/V1_CHARACTER_STRESS_100.unity";

        private const string PresenterNamespace = "StrategyDefense.ToonyPeopleProduction";
        private const string PackageSha256 = "BB99B5EA0E55A109E50004C9BA7F45A7CEEBDC125D14E84D80777C2F0C4A235B";

        private static readonly Dictionary<string, Material> Materials = new Dictionary<string, Material>();
        private static readonly Dictionary<string, RuntimeAnimatorController> RoleControllers = new Dictionary<string, RuntimeAnimatorController>();
        private static readonly Dictionary<string, AnimationClip> BaseClips = new Dictionary<string, AnimationClip>();
        private static readonly Dictionary<string, GameObject> ProductionPrefabs = new Dictionary<string, GameObject>();
        private static readonly List<PrefabAudit> PrefabAudits = new List<PrefabAudit>();

        private sealed class CharacterSpec
        {
            public readonly string role;
            public readonly string sourcePrefab;
            public readonly string productionName;
            public readonly string animationFolder;
            public readonly string animationPrefix;
            public readonly bool mounted;
            public readonly string[] keptSockets;

            public CharacterSpec(
                string role,
                string sourcePrefab,
                string productionName,
                string animationFolder,
                string animationPrefix,
                bool mounted,
                params string[] keptSockets)
            {
                this.role = role;
                this.sourcePrefab = sourcePrefab;
                this.productionName = productionName;
                this.animationFolder = animationFolder;
                this.animationPrefix = animationPrefix;
                this.mounted = mounted;
                this.keptSockets = keptSockets;
            }
        }

        private static readonly CharacterSpec[] Specs =
        {
            new CharacterSpec("Infantry", "TT_Swordman", "CHAR_Infantry_V1", "Infantry", "infantry", false,
                "HEAD_CONTAINER", "R_hand_container", "L_shield_container"),
            new CharacterSpec("Spearman", "TT_Spearman", "CHAR_Spearman_V1", "Spear_shield", "spearshield", false,
                "HEAD_CONTAINER", "R_hand_container", "L_shield_container"),
            new CharacterSpec("Archer", "TT_Archer", "CHAR_Archer_V1", "Archer", "archer", false,
                "HEAD_CONTAINER", "L_hand_container", "R_hand_container", "Backpack_container"),
            new CharacterSpec("Shield", "TT_Heavy_Infantry", "CHAR_Shield_V1", "Shield", "shield", false,
                "HEAD_CONTAINER", "R_hand_container", "L_shield_container"),
            new CharacterSpec("LightCavalry", "TT_Light_Cavalry", "CHAR_LightCavalry_V1", "cavalry_shield", "cav_shield", true,
                "HEAD_CONTAINER", "R_hand_container", "L_shield_container"),
            new CharacterSpec("Engineer", "TT_Peasant", "CHAR_Engineer_V1", "Infantry", "infantry", false,
                "HEAD_CONTAINER", "R_hand_container", "Backpack_container"),
            new CharacterSpec("General", "TT_Commander", "CHAR_General_V1", "Shield", "shield", false,
                "HEAD_CONTAINER", "R_hand_container", "L_shield_container")
        };

        [Serializable]
        private sealed class AnimationAudit
        {
            public string state;
            public string path;
            public string clip;
            public bool inPlace;
            public bool loop;
        }

        [Serializable]
        private sealed class PrefabAudit
        {
            public string role;
            public string sourcePrefab;
            public string productionPrefab;
            public string sourceModel;
            public int sourceGameObjects;
            public int sourceActiveGameObjects;
            public int sourceRendererComponents;
            public int sourceActiveRenderers;
            public int productionGameObjects;
            public int productionInactiveGameObjects;
            public int physicallyRemovedGameObjects;
            public int lod0Renderers;
            public int lod1Renderers;
            public int lod0Triangles;
            public int lod1Triangles;
            public int animatorCount;
            public int materialSlots;
            public int uniqueMaterials;
            public int uniqueTextures;
            public bool hasLodGroup;
            public bool lod1SingleSkinnedRenderer;
            public bool rootMotionDisabled;
            public bool missingScripts;
            public bool sourceModelReadWriteEnabledAfterBuild;
            public string rig;
            public string[] keptSockets;
            public string[] activeMeshObjects;
            public List<AnimationAudit> animations = new List<AnimationAudit>();
        }

        [Serializable]
        private sealed class SceneAudit
        {
            public string name;
            public string path;
            public int unitCount;
            public int blueUnits;
            public int redUnits;
        }

        [Serializable]
        private sealed class ProductionAudit
        {
            public string capturedAt;
            public string engineVersion;
            public string packageSha256;
            public string licenseStatus;
            public string renderPipeline;
            public bool srpBatcher;
            public string blueMaterial;
            public string redMaterial;
            public string baseAnimatorController;
            public string animatorStrategy;
            public string rootMotionPolicy;
            public string blockAnimationStatus;
            public string lodStrategy;
            public string[] readWriteDisabledModels;
            public List<PrefabAudit> prefabs = new List<PrefabAudit>();
            public List<SceneAudit> scenes = new List<SceneAudit>();
            public string notes;
        }

        [Serializable]
        private sealed class BuildAudit
        {
            public string capturedAt;
            public string engineVersion;
            public string result;
            public double productionSetupSeconds;
            public double desktopBuildSeconds;
            public long buildReportBytes;
            public long directoryBytes;
            public int fileCount;
            public int totalErrors;
            public int totalWarnings;
            public string outputPath;
        }

        private sealed class BuiltScene
        {
            public string path;
            public int units;
            public int blue;
            public int red;

            public BuiltScene(string path, int units, int blue, int red)
            {
                this.path = path;
                this.units = units;
                this.blue = blue;
                this.red = red;
            }
        }

        [MenuItem("Strategy Defense/V1 Characters/Create Production Assets And Scenes")]
        public static void CreateProductionAndScenesOnly()
        {
            BuildProductionAssetsAndScenes();
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
        }

        [MenuItem("Strategy Defense/V1 Characters/Configure And Build Desktop Evidence Player")]
        public static void ConfigureAndBuildDesktop()
        {
            if (!EditorUserBuildSettings.SwitchActiveBuildTarget(BuildTargetGroup.Standalone, BuildTarget.StandaloneWindows64))
            {
                throw new InvalidOperationException("Unable to switch the production project to Windows Standalone.");
            }

            Stopwatch total = Stopwatch.StartNew();
            BuildProductionAssetsAndScenes();
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            double setupSeconds = total.Elapsed.TotalSeconds;

            string outputDirectory = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "Builds", "Windows"));
            Directory.CreateDirectory(outputDirectory);
            string executable = Path.Combine(outputDirectory, "ToonyPeopleV1Production.exe");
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
            var evidence = new BuildAudit
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                result = report.summary.result.ToString(),
                productionSetupSeconds = setupSeconds,
                desktopBuildSeconds = buildTimer.Elapsed.TotalSeconds,
                buildReportBytes = (long)report.summary.totalSize,
                directoryBytes = files.Sum(path => new FileInfo(path).Length),
                fileCount = files.Length,
                totalErrors = report.summary.totalErrors,
                totalWarnings = report.summary.totalWarnings,
                outputPath = executable
            };
            File.WriteAllText(Path.Combine(GetEvidenceDirectory(), "TOONY_PEOPLE_V1_DESKTOP_BUILD.json"), JsonUtility.ToJson(evidence, true));
            if (report.summary.result != BuildResult.Succeeded)
            {
                throw new InvalidOperationException($"V1 ToonyPeople desktop build failed: {report.summary.result}; errors={report.summary.totalErrors}");
            }
        }

        private static void BuildProductionAssetsAndScenes()
        {
            ResetGeneratedAssets();
            ConfigureProject();
            ConfigureSourceModelReadWrite(true);
            CreateMaterials();
            CreateControllers();
            CreateProductionPrefabs();

            var scenes = new List<BuiltScene>
            {
                CreateLineupScene(),
                CreateBattleScene(),
                CreateStressScene(20, Stress20ScenePath),
                CreateStressScene(50, Stress50ScenePath),
                CreateStressScene(100, Stress100ScenePath)
            };

            EditorBuildSettings.scenes = GetScenePaths()
                .Select(path => new EditorBuildSettingsScene(path, true))
                .ToArray();

            // LOD mesh generation needs CPU mesh data; turn it off only after all derived meshes exist.
            ConfigureSourceModelReadWrite(false);
            WriteProductionAudit(scenes);
            AssetDatabase.SaveAssets();
        }

        private static void ConfigureProject()
        {
            PlayerSettings.companyName = "Strategy Defense";
            PlayerSettings.productName = "Strategy Defense V1 Character Production";
            PlayerSettings.colorSpace = ColorSpace.Linear;
            PlayerSettings.defaultScreenWidth = 1280;
            PlayerSettings.defaultScreenHeight = 720;
            PlayerSettings.fullScreenMode = FullScreenMode.Windowed;
            PlayerSettings.runInBackground = true;
            PlayerSettings.resizableWindow = true;
            PlayerSettings.usePlayerLog = true;

            QualitySettings.vSyncCount = 0;
            QualitySettings.shadowDistance = 36f;
            QualitySettings.shadowCascades = 2;
            QualitySettings.antiAliasing = 2;

            string pipelinePath = SettingsRoot + "/V1_CHARACTER_MOBILE_URP.asset";
            UniversalRenderPipelineAsset pipeline = UniversalRenderPipelineAsset.Create();
            pipeline.name = "V1_CHARACTER_MOBILE_URP";
            pipeline.useSRPBatcher = true;
            pipeline.useSRPDynamicBatching = false;
            pipeline.renderScale = 1f;
            pipeline.msaaSampleCount = 2;
            pipeline.shadowDistance = 36f;
            pipeline.shadowCascadeCount = 2;
            pipeline.maxAdditionalLightsCount = 0;
            pipeline.supportsCameraDepthTexture = true;
            pipeline.supportsCameraOpaqueTexture = false;
            AssetDatabase.CreateAsset(pipeline, pipelinePath);

            SerializedObject serialized = new SerializedObject(pipeline);
            SetSerializedBool(serialized, "m_MainLightShadowsSupported", true);
            SetSerializedBool(serialized, "m_AdditionalLightShadowsSupported", false);
            SetSerializedBool(serialized, "m_SoftShadowsSupported", true);
            SerializedProperty rendererList = serialized.FindProperty("m_RendererDataList");
            if (rendererList != null && rendererList.arraySize > 0)
            {
                ScriptableRendererData rendererData = rendererList.GetArrayElementAtIndex(0).objectReferenceValue as ScriptableRendererData;
                if (rendererData != null && !AssetDatabase.Contains(rendererData))
                {
                    rendererData.name = "V1_CHARACTER_UniversalRenderer";
                    AssetDatabase.AddObjectToAsset(rendererData, pipeline);
                }
            }
            serialized.ApplyModifiedPropertiesWithoutUndo();
            EditorUtility.SetDirty(pipeline);

            GraphicsSettings.defaultRenderPipeline = pipeline;
            QualitySettings.renderPipeline = pipeline;
            GraphicsSettings.useScriptableRenderPipelineBatching = true;
        }

        private static void CreateMaterials()
        {
            Materials.Clear();
            Materials["Blue"] = CreateUrpMaterial(
                "MAT_Unit_Blue",
                Color.white,
                UnitTextureRoot + "/TT_RTS_Units_blue.tga",
                0.08f,
                true);
            Materials["Red"] = CreateUrpMaterial(
                "MAT_Unit_Red",
                Color.white,
                UnitTextureRoot + "/TT_RTS_Units_red.tga",
                0.08f,
                true);
            Materials["Grass"] = CreateUrpMaterial("MAT_Stage_Grass", new Color(0.38f, 0.65f, 0.31f), null, 0.04f, false);
            Materials["GrassDark"] = CreateUrpMaterial("MAT_Stage_GrassDark", new Color(0.22f, 0.43f, 0.18f), null, 0.03f, false);
            Materials["Earth"] = CreateUrpMaterial("MAT_Stage_Earth", new Color(0.58f, 0.40f, 0.23f), null, 0.05f, false);
            Materials["Stone"] = CreateUrpMaterial("MAT_Stage_Stone", new Color(0.54f, 0.56f, 0.58f), null, 0.10f, false);
            Materials["BlueMarker"] = CreateUrpMaterial("MAT_Stage_Blue", new Color(0.10f, 0.37f, 0.82f), null, 0.12f, false);
            Materials["RedMarker"] = CreateUrpMaterial("MAT_Stage_Red", new Color(0.78f, 0.13f, 0.11f), null, 0.12f, false);
        }

        private static Material CreateUrpMaterial(string name, Color color, string texturePath, float smoothness, bool instancing)
        {
            Shader shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null) throw new InvalidOperationException("URP Lit shader is unavailable.");
            var material = new Material(shader)
            {
                name = name,
                enableInstancing = instancing
            };
            material.SetColor("_BaseColor", color);
            material.SetFloat("_Metallic", 0f);
            material.SetFloat("_Smoothness", smoothness);
            if (!string.IsNullOrWhiteSpace(texturePath))
            {
                Texture2D texture = AssetDatabase.LoadAssetAtPath<Texture2D>(texturePath);
                if (texture == null) throw new FileNotFoundException("Missing required ToonyPeople faction atlas", texturePath);
                material.SetTexture("_BaseMap", texture);
            }
            string path = MaterialsRoot + "/" + name + ".mat";
            AssetDatabase.CreateAsset(material, path);
            return material;
        }

        private static void CreateControllers()
        {
            RoleControllers.Clear();
            BaseClips.Clear();
            BaseClips["Idle"] = LoadClip(false, "Infantry", "infantry_01_idle");
            BaseClips["Walk"] = LoadClip(false, "Infantry", "infantry_02_walk");
            BaseClips["Run"] = LoadClip(false, "Infantry", "infantry_03_run");
            BaseClips["Attack"] = LoadClip(false, "Infantry", "infantry_04_attack_A");
            BaseClips["Hit"] = LoadClip(false, "Infantry", "infantry_05_damage");
            BaseClips["Death"] = LoadClip(false, "Infantry", "infantry_06_death_A");

            AnimatorController baseController = AnimatorController.CreateAnimatorControllerAtPath(ControllersRoot + "/UnitAnimatorBase.controller");
            baseController.AddParameter("MoveSpeed", AnimatorControllerParameterType.Float);
            baseController.AddParameter("Attack", AnimatorControllerParameterType.Trigger);
            baseController.AddParameter("Hit", AnimatorControllerParameterType.Trigger);
            baseController.AddParameter("Death", AnimatorControllerParameterType.Trigger);
            baseController.AddParameter("Block", AnimatorControllerParameterType.Bool);

            AnimatorStateMachine machine = baseController.layers[0].stateMachine;
            foreach (ChildAnimatorState child in machine.states.ToArray()) machine.RemoveState(child.state);

            AnimatorState idle = AddState(machine, "Idle", BaseClips["Idle"], new Vector3(80f, 80f, 0f));
            AnimatorState walk = AddState(machine, "Walk", BaseClips["Walk"], new Vector3(80f, 200f, 0f));
            AnimatorState run = AddState(machine, "Run", BaseClips["Run"], new Vector3(80f, 300f, 0f));

            var moveTree = new BlendTree
            {
                name = "MoveBlend",
                blendType = BlendTreeType.Simple1D,
                blendParameter = "MoveSpeed",
                useAutomaticThresholds = false
            };
            AssetDatabase.AddObjectToAsset(moveTree, baseController);
            moveTree.AddChild(BaseClips["Walk"], 0.15f);
            moveTree.AddChild(BaseClips["Run"], 1f);
            AnimatorState move = AddState(machine, "Move", moveTree, new Vector3(330f, 140f, 0f));

            AnimatorState attack = AddState(machine, "Attack", BaseClips["Attack"], new Vector3(580f, 40f, 0f));
            AnimatorState hit = AddState(machine, "Hit", BaseClips["Hit"], new Vector3(580f, 130f, 0f));
            AnimatorState death = AddState(machine, "Death", BaseClips["Death"], new Vector3(580f, 220f, 0f));
            AddState(machine, "RangedAttack", BaseClips["Attack"], new Vector3(580f, 310f, 0f));
            AddState(machine, "MountedMove", BaseClips["Run"], new Vector3(330f, 300f, 0f));
            AddState(machine, "Block", BaseClips["Idle"], new Vector3(330f, 390f, 0f));
            machine.defaultState = idle;

            AnimatorStateTransition idleToMove = idle.AddTransition(move);
            idleToMove.hasExitTime = false;
            idleToMove.duration = 0.10f;
            idleToMove.AddCondition(AnimatorConditionMode.Greater, 0.05f, "MoveSpeed");
            AnimatorStateTransition moveToIdle = move.AddTransition(idle);
            moveToIdle.hasExitTime = false;
            moveToIdle.duration = 0.10f;
            moveToIdle.AddCondition(AnimatorConditionMode.Less, 0.05f, "MoveSpeed");
            AddAnyStateTrigger(machine, attack, "Attack");
            AddAnyStateTrigger(machine, hit, "Hit");
            AddAnyStateTrigger(machine, death, "Death");
            AddExitTransition(attack, idle, 0.92f);
            AddExitTransition(hit, idle, 0.92f);

            // Keep explicit Walk/Run states for deterministic six-state visual validation.
            walk.writeDefaultValues = true;
            run.writeDefaultValues = true;

            foreach (CharacterSpec spec in Specs)
            {
                Dictionary<string, AnimationClip> roleClips = LoadRoleClips(spec);
                var overrides = new AnimatorOverrideController(baseController)
                {
                    name = "AOC_" + spec.role + "_V1"
                };
                var replacements = new List<KeyValuePair<AnimationClip, AnimationClip>>();
                overrides.GetOverrides(replacements);
                for (int index = 0; index < replacements.Count; index++)
                {
                    AnimationClip original = replacements[index].Key;
                    string key = BaseClips.First(pair => pair.Value == original).Key;
                    replacements[index] = new KeyValuePair<AnimationClip, AnimationClip>(original, roleClips[key]);
                }
                overrides.ApplyOverrides(replacements);
                AssetDatabase.CreateAsset(overrides, ControllersRoot + "/" + overrides.name + ".overrideController");
                RoleControllers[spec.role] = overrides;
            }
        }

        private static AnimatorState AddState(AnimatorStateMachine machine, string name, Motion motion, Vector3 position)
        {
            AnimatorState state = machine.AddState(name, position);
            state.motion = motion;
            state.writeDefaultValues = true;
            return state;
        }

        private static void AddAnyStateTrigger(AnimatorStateMachine machine, AnimatorState target, string parameter)
        {
            AnimatorStateTransition transition = machine.AddAnyStateTransition(target);
            transition.hasExitTime = false;
            transition.duration = 0.06f;
            transition.canTransitionToSelf = false;
            transition.AddCondition(AnimatorConditionMode.If, 0f, parameter);
        }

        private static void AddExitTransition(AnimatorState from, AnimatorState to, float exitTime)
        {
            AnimatorStateTransition transition = from.AddTransition(to);
            transition.hasExitTime = true;
            transition.exitTime = exitTime;
            transition.duration = 0.08f;
        }

        private static Dictionary<string, AnimationClip> LoadRoleClips(CharacterSpec spec)
        {
            return new Dictionary<string, AnimationClip>
            {
                ["Idle"] = LoadClip(spec.mounted, spec.animationFolder, spec.animationPrefix + "_01_idle"),
                ["Walk"] = LoadClip(spec.mounted, spec.animationFolder, spec.animationPrefix + "_02_walk"),
                ["Run"] = LoadClip(spec.mounted, spec.animationFolder, spec.animationPrefix + "_03_run"),
                ["Attack"] = LoadClip(spec.mounted, spec.animationFolder, spec.animationPrefix + "_04_attack_A", spec.animationPrefix + "_04_attack"),
                ["Hit"] = LoadClip(spec.mounted, spec.animationFolder, spec.animationPrefix + "_05_damage"),
                ["Death"] = LoadClip(spec.mounted, spec.animationFolder, spec.animationPrefix + "_06_death_A", spec.animationPrefix + "_06_death")
            };
        }

        private static AnimationClip LoadClip(bool mounted, string folder, params string[] candidateNames)
        {
            string root = mounted ? CavalryAnimationRoot : InfantryAnimationRoot;
            foreach (string candidate in candidateNames)
            {
                string path = root + "/" + folder + "/" + candidate + ".FBX";
                AnimationClip clip = AssetDatabase.LoadAllAssetsAtPath(path)
                    .OfType<AnimationClip>()
                    .FirstOrDefault(item => item.name.IndexOf("__preview", StringComparison.OrdinalIgnoreCase) < 0);
                if (clip != null) return clip;
            }
            throw new FileNotFoundException($"Missing animation clip for {folder}: {string.Join(", ", candidateNames)}");
        }

        private static void CreateProductionPrefabs()
        {
            ProductionPrefabs.Clear();
            PrefabAudits.Clear();
            foreach (CharacterSpec spec in Specs)
            {
                string sourcePath = SourcePrefabRoot + "/" + spec.sourcePrefab + ".prefab";
                GameObject source = AssetDatabase.LoadAssetAtPath<GameObject>(sourcePath);
                if (source == null) throw new FileNotFoundException("Missing source character prefab", sourcePath);

                GameObject instance = PrefabUtility.InstantiatePrefab(source) as GameObject;
                if (instance == null) throw new InvalidOperationException("Unable to instantiate " + sourcePath);
                int sourceNodes = instance.GetComponentsInChildren<Transform>(true).Length;
                int sourceActiveNodes = instance.GetComponentsInChildren<Transform>(true).Count(item => item.gameObject.activeInHierarchy);
                int sourceRenderers = instance.GetComponentsInChildren<Renderer>(true).Length;
                int sourceActiveRenderers = instance.GetComponentsInChildren<Renderer>(true)
                    .Count(item => item.enabled && item.gameObject.activeInHierarchy);

                PrefabUtility.UnpackPrefabInstance(instance, PrefabUnpackMode.Completely, InteractionMode.AutomatedAction);
                RemoveInactiveHierarchy(instance);
                RemoveUnusedSockets(instance, spec.keptSockets);
                instance.name = spec.productionName;
                instance.transform.position = Vector3.zero;
                instance.transform.rotation = Quaternion.identity;
                instance.transform.localScale = Vector3.one;

                Animator animator = instance.GetComponent<Animator>() ?? instance.GetComponentInChildren<Animator>(true);
                if (animator == null) throw new InvalidOperationException(spec.sourcePrefab + " has no Animator after pruning.");
                animator.runtimeAnimatorController = RoleControllers[spec.role];
                animator.applyRootMotion = false;
                animator.cullingMode = AnimatorCullingMode.CullUpdateTransforms;
                animator.updateMode = AnimatorUpdateMode.Normal;

                Renderer[] lod0Renderers = instance.GetComponentsInChildren<Renderer>(true)
                    .Where(renderer => renderer.enabled && renderer.gameObject.activeInHierarchy)
                    .ToArray();
                ApplySharedMaterial(lod0Renderers, Materials["Blue"]);
                if (lod0Renderers.Length < 3 || lod0Renderers.Length > 5)
                {
                    throw new InvalidOperationException($"Unexpected active renderer count for {spec.sourcePrefab}: {lod0Renderers.Length}");
                }

                // Do not use ?? here: Unity's destroyed/missing component wrapper is not
                // CLR-null, while its overloaded == null correctly detects the fake-null.
                LODGroup lodGroup = instance.GetComponent<LODGroup>();
                if (lodGroup == null) lodGroup = instance.AddComponent<LODGroup>();
                if (lodGroup == null) throw new MissingComponentException("Unable to attach LODGroup to " + instance.name);
                SkinnedMeshRenderer lod1 = CreateCombinedLodRenderer(instance, spec, lod0Renderers);
                lodGroup.fadeMode = LODFadeMode.None;
                lodGroup.animateCrossFading = false;
                lodGroup.SetLODs(new[]
                {
                    new LOD(0.14f, lod0Renderers),
                    new LOD(0.01f, new Renderer[] { lod1 })
                });
                lodGroup.RecalculateBounds();

                Component presenter = AddPresenter(instance, spec, animator);
                Renderer[] allCharacterRenderers = instance.GetComponentsInChildren<Renderer>(true);
                SetMemberIfPresent(presenter, "animator", animator);
                SetMemberIfPresent(presenter, "characterRenderers", allCharacterRenderers);
                SetMemberIfPresent(presenter, "blueMaterial", Materials["Blue"]);
                SetMemberIfPresent(presenter, "redMaterial", Materials["Red"]);
                SetEnumMemberIfPresent(presenter, "role", spec.role);
                SetEnumMemberIfPresent(presenter, "faction", "Blue");
                SetMemberIfPresent(presenter, "usesRangedAttack", spec.role == "Archer");
                // The source package has no distinct Block clip. Keep this capability
                // false instead of presenting the base controller's idle proxy as proof.
                SetMemberIfPresent(presenter, "supportsBlock", false);
                if (spec.mounted)
                {
                    SetMemberIfPresent(presenter, "horseRoot", FindFirst(instance.transform, "Bip001"));
                    SetMemberIfPresent(presenter, "riderRoot", FindFirst(instance.transform, "Bip002"));
                }

                string productionPath = PrefabsRoot + "/" + spec.productionName + ".prefab";
                GameObject saved = PrefabUtility.SaveAsPrefabAsset(instance, productionPath);
                if (saved == null) throw new InvalidOperationException("Failed to save production prefab " + productionPath);
                UnityEngine.Object.DestroyImmediate(instance);

                ProductionPrefabs[spec.role] = saved;
                LOD[] lods = saved.GetComponent<LODGroup>().GetLODs();
                Renderer[] allSavedRenderers = saved.GetComponentsInChildren<Renderer>(true);
                var uniqueMaterials = allSavedRenderers.SelectMany(renderer => renderer.sharedMaterials)
                    .Where(material => material != null).Distinct().ToArray();
                PrefabAudits.Add(new PrefabAudit
                {
                    role = spec.role,
                    sourcePrefab = sourcePath,
                    productionPrefab = productionPath,
                    sourceModel = spec.mounted ? CavalryModelPath : CharacterModelPath,
                    sourceGameObjects = sourceNodes,
                    sourceActiveGameObjects = sourceActiveNodes,
                    sourceRendererComponents = sourceRenderers,
                    sourceActiveRenderers = sourceActiveRenderers,
                    productionGameObjects = saved.GetComponentsInChildren<Transform>(true).Length,
                    productionInactiveGameObjects = saved.GetComponentsInChildren<Transform>(true).Count(item => !item.gameObject.activeSelf),
                    physicallyRemovedGameObjects = sourceNodes - saved.GetComponentsInChildren<Transform>(true).Length,
                    lod0Renderers = lods[0].renderers.Length,
                    lod1Renderers = lods[1].renderers.Length,
                    lod0Triangles = lods[0].renderers.Sum(GetTriangleCount),
                    lod1Triangles = lods[1].renderers.Sum(GetTriangleCount),
                    animatorCount = saved.GetComponentsInChildren<Animator>(true).Length,
                    materialSlots = allSavedRenderers.Sum(renderer => renderer.sharedMaterials.Length),
                    uniqueMaterials = uniqueMaterials.Length,
                    uniqueTextures = uniqueMaterials.Select(material => material.mainTexture).Where(texture => texture != null).Distinct().Count(),
                    hasLodGroup = true,
                    lod1SingleSkinnedRenderer = lods[1].renderers.Length == 1 && lods[1].renderers[0] is SkinnedMeshRenderer,
                    rootMotionDisabled = !saved.GetComponentInChildren<Animator>(true).applyRootMotion,
                    missingScripts = GameObjectUtility.GetMonoBehavioursWithMissingScriptCount(saved) > 0,
                    rig = spec.mounted ? "Generic rider + horse" : "Humanoid",
                    keptSockets = spec.keptSockets,
                    activeMeshObjects = lods[0].renderers
                        .Where(renderer => renderer != null)
                        .Select(renderer => renderer.gameObject.name)
                        .OrderBy(name => name)
                        .ToArray(),
                    animations = CreateAnimationAudits(spec)
                });
            }
        }

        private static void RemoveInactiveHierarchy(GameObject root)
        {
            Transform[] inactive = root.GetComponentsInChildren<Transform>(true)
                .Where(item => item != root.transform && !item.gameObject.activeInHierarchy)
                .OrderByDescending(GetDepth)
                .ToArray();
            foreach (Transform item in inactive)
            {
                if (item != null) UnityEngine.Object.DestroyImmediate(item.gameObject);
            }
        }

        private static void RemoveUnusedSockets(GameObject root, IEnumerable<string> keptSockets)
        {
            var kept = new HashSet<string>(keptSockets, StringComparer.Ordinal);
            string[] knownSockets =
            {
                "HEAD_CONTAINER", "R_hand_container", "L_hand_container", "L_shield_container", "Backpack_container"
            };
            Transform[] transforms = root.GetComponentsInChildren<Transform>(true);
            foreach (Transform item in transforms)
            {
                if (!knownSockets.Contains(item.name) || kept.Contains(item.name)) continue;
                if (item.childCount != 0)
                {
                    throw new InvalidOperationException($"Refusing to remove non-empty socket {item.name} from {root.name}.");
                }
                UnityEngine.Object.DestroyImmediate(item.gameObject);
            }
        }

        private static SkinnedMeshRenderer CreateCombinedLodRenderer(GameObject root, CharacterSpec spec, Renderer[] sourceRenderers)
        {
            var targetObject = new GameObject("LOD1_Combined");
            targetObject.transform.SetParent(root.transform, false);
            var target = targetObject.AddComponent<SkinnedMeshRenderer>();
            target.sharedMaterial = Materials["Blue"];
            target.shadowCastingMode = ShadowCastingMode.On;
            target.receiveShadows = true;
            target.updateWhenOffscreen = false;

            var vertices = new List<Vector3>();
            var normals = new List<Vector3>();
            var uv = new List<Vector2>();
            var triangles = new List<int>();
            var weights = new List<BoneWeight>();
            var bones = new List<Transform>();
            var boneToIndex = new Dictionary<Transform, int>();

            Func<Transform, int> addBone = bone =>
            {
                if (bone == null) bone = root.transform;
                if (boneToIndex.TryGetValue(bone, out int existing)) return existing;
                int index = bones.Count;
                bones.Add(bone);
                boneToIndex.Add(bone, index);
                return index;
            };

            foreach (Renderer source in sourceRenderers)
            {
                Mesh mesh = GetRendererMesh(source);
                if (mesh == null) continue;
                if (!mesh.isReadable)
                {
                    throw new InvalidOperationException($"LOD1 build requires readable source mesh {mesh.name}. Read/Write is disabled only after generation.");
                }

                int vertexOffset = vertices.Count;
                Matrix4x4 toTarget = target.transform.worldToLocalMatrix * source.transform.localToWorldMatrix;
                Matrix4x4 normalMatrix = toTarget.inverse.transpose;
                Vector3[] sourceVertices = mesh.vertices;
                Vector3[] sourceNormals = mesh.normals;
                Vector2[] sourceUv = mesh.uv;
                for (int index = 0; index < sourceVertices.Length; index++)
                {
                    vertices.Add(toTarget.MultiplyPoint3x4(sourceVertices[index]));
                    normals.Add(sourceNormals != null && sourceNormals.Length == sourceVertices.Length
                        ? normalMatrix.MultiplyVector(sourceNormals[index]).normalized
                        : Vector3.up);
                    uv.Add(sourceUv != null && sourceUv.Length == sourceVertices.Length ? sourceUv[index] : Vector2.zero);
                }

                if (source is SkinnedMeshRenderer skinned)
                {
                    int[] remap = skinned.bones.Select(addBone).ToArray();
                    BoneWeight[] sourceWeights = mesh.boneWeights;
                    if (sourceWeights.Length != sourceVertices.Length)
                    {
                        throw new InvalidOperationException($"Skinned mesh {mesh.name} has invalid bone weights.");
                    }
                    foreach (BoneWeight original in sourceWeights)
                    {
                        BoneWeight mapped = original;
                        mapped.boneIndex0 = remap[original.boneIndex0];
                        mapped.boneIndex1 = remap[original.boneIndex1];
                        mapped.boneIndex2 = remap[original.boneIndex2];
                        mapped.boneIndex3 = remap[original.boneIndex3];
                        weights.Add(mapped);
                    }
                }
                else
                {
                    Transform rigidBone = FindAttachmentBone(source.transform, root.transform);
                    int rigidIndex = addBone(rigidBone);
                    for (int index = 0; index < sourceVertices.Length; index++)
                    {
                        weights.Add(new BoneWeight { boneIndex0 = rigidIndex, weight0 = 1f });
                    }
                }

                for (int subMesh = 0; subMesh < mesh.subMeshCount; subMesh++)
                {
                    int[] indices = mesh.GetTriangles(subMesh);
                    for (int index = 0; index < indices.Length; index++) triangles.Add(indices[index] + vertexOffset);
                }
            }

            if (vertices.Count == 0 || bones.Count == 0)
            {
                throw new InvalidOperationException("Unable to create combined LOD1 for " + spec.role);
            }

            var combined = new Mesh
            {
                name = spec.productionName + "_LOD1_Combined",
                indexFormat = vertices.Count > 65535 ? IndexFormat.UInt32 : IndexFormat.UInt16
            };
            combined.SetVertices(vertices);
            combined.SetNormals(normals);
            combined.SetUVs(0, uv);
            combined.boneWeights = weights.ToArray();
            combined.bindposes = bones.Select(bone => bone.worldToLocalMatrix * target.transform.localToWorldMatrix).ToArray();
            combined.SetTriangles(triangles, 0, true);
            combined.RecalculateBounds();
            AssetDatabase.CreateAsset(combined, MeshesRoot + "/" + combined.name + ".asset");

            target.sharedMesh = combined;
            target.bones = bones.ToArray();
            SkinnedMeshRenderer firstSkinned = sourceRenderers.OfType<SkinnedMeshRenderer>().FirstOrDefault();
            target.rootBone = firstSkinned != null && firstSkinned.rootBone != null ? firstSkinned.rootBone : root.transform;
            target.localBounds = combined.bounds;
            return target;
        }

        private static Transform FindAttachmentBone(Transform transform, Transform root)
        {
            Transform current = transform.parent;
            while (current != null && current != root)
            {
                if (current.name.StartsWith("Bip", StringComparison.Ordinal) || current.name == "Bone_mount") return current;
                current = current.parent;
            }
            return root;
        }

        private static Component AddPresenter(GameObject instance, CharacterSpec spec, Animator animator)
        {
            Type presenterType = spec.mounted
                ? ResolveRequiredType(
                    PresenterNamespace + ".MountedAnimatorPresenter",
                    PresenterNamespace + ".MountedPresenter")
                : ResolveRequiredType(PresenterNamespace + ".InfantryPresenter");
            Component presenter = instance.GetComponent(presenterType) ?? instance.AddComponent(presenterType);
            SetMemberIfPresent(presenter, "animator", animator);
            return presenter;
        }

        private static BuiltScene CreateLineupScene()
        {
            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            scene.name = "V1_CHARACTER_LINEUP";
            GameObject root = new GameObject("V1_CHARACTER_LINEUP");
            BuildStage(root.transform, new Vector3(24f, 0.6f, 14f), true);
            Camera camera = BuildCamera(root.transform, new Vector3(0f, 13f, -17f), new Vector3(0f, 0.8f, 2.2f), 8.6f);

            var presenters = new List<Component>();
            for (int faction = 0; faction < 2; faction++)
            {
                bool blue = faction == 0;
                for (int index = 0; index < Specs.Length; index++)
                {
                    float x = (index - 3) * 2.65f;
                    float z = blue ? -0.9f : 4.6f;
                    GameObject unit = InstantiateProductionUnit(Specs[index], root.transform, new Vector3(x, 0f, z), blue, 180f);
                    unit.name = (blue ? "Blue_" : "Red_") + Specs[index].productionName;
                    presenters.Add(GetPresenter(unit));
                    CreateCylinder("RoleMarker", root.transform, new Vector3(x, 0.035f, z), new Vector3(1.0f, 0.035f, 1.0f), blue ? Materials["BlueMarker"] : Materials["RedMarker"]);
                }
            }
            AddCapture(root, camera, presenters, presenters, "Lineup", 14);
            EditorSceneManager.SaveScene(scene, LineupScenePath);
            return new BuiltScene(LineupScenePath, 14, 7, 7);
        }

        private static BuiltScene CreateBattleScene()
        {
            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            scene.name = "V1_CHARACTER_BATTLE_TEST";
            GameObject root = new GameObject("V1_CHARACTER_BATTLE_TEST");
            BuildStage(root.transform, new Vector3(28f, 0.6f, 18f), false);
            Camera camera = BuildCamera(root.transform, new Vector3(0f, 16f, -20f), new Vector3(0f, 0.8f, 2.5f), 10.5f);

            var presenters = new List<Component>();
            for (int index = 0; index < 11; index++)
            {
                CharacterSpec spec = Specs[index % Specs.Length];
                float x = -8f + (index % 6) * 2.6f;
                float z = -2.8f + (index / 6) * 2.6f;
                GameObject unit = InstantiateProductionUnit(spec, root.transform, new Vector3(x, 0f, z), true, 180f);
                presenters.Add(GetPresenter(unit));
            }
            for (int index = 0; index < 9; index++)
            {
                CharacterSpec spec = Specs[(index + 2) % Specs.Length];
                float x = -5.5f + (index % 5) * 2.6f;
                float z = 7.5f - (index / 5) * 2.6f;
                GameObject unit = InstantiateProductionUnit(spec, root.transform, new Vector3(x, 0f, z), false, 0f);
                presenters.Add(GetPresenter(unit));
            }
            AddCapture(root, camera, presenters, presenters.Take(7).ToList(), "Battle", 20);
            EditorSceneManager.SaveScene(scene, BattleScenePath);
            return new BuiltScene(BattleScenePath, 20, 11, 9);
        }

        private static BuiltScene CreateStressScene(int count, string scenePath)
        {
            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            scene.name = "V1_CHARACTER_STRESS_" + count;
            GameObject root = new GameObject(scene.name);
            int columns = Mathf.CeilToInt(Mathf.Sqrt(count));
            int rows = Mathf.CeilToInt(count / (float)columns);
            float width = Mathf.Max(26f, columns * 2.25f + 4f);
            float depth = Mathf.Max(18f, rows * 2.25f + 4f);
            BuildStage(root.transform, new Vector3(width, 0.6f, depth), false);
            Camera camera = BuildCamera(
                root.transform,
                new Vector3(0f, 23f, -25f),
                new Vector3(0f, 0.5f, 2f),
                Mathf.Max(11f, depth * 0.58f));

            var presenters = new List<Component>();
            int blue = 0;
            int red = 0;
            for (int index = 0; index < count; index++)
            {
                int row = index / columns;
                int column = index % columns;
                bool isBlue = row < rows / 2 || (rows % 2 != 0 && row == rows / 2 && column < columns / 2);
                CharacterSpec spec = Specs[index % Specs.Length];
                float x = (column - (columns - 1) * 0.5f) * 2.15f;
                float z = (row - (rows - 1) * 0.5f) * 2.15f + 2f;
                GameObject unit = InstantiateProductionUnit(spec, root.transform, new Vector3(x, 0f, z), isBlue, isBlue ? 180f : 0f);
                presenters.Add(GetPresenter(unit));
                if (isBlue) blue++; else red++;
            }
            AddCapture(root, camera, presenters, presenters.Take(Mathf.Min(7, presenters.Count)).ToList(), "Stress", count);
            EditorSceneManager.SaveScene(scene, scenePath);
            return new BuiltScene(scenePath, count, blue, red);
        }

        private static GameObject InstantiateProductionUnit(
            CharacterSpec spec,
            Transform parent,
            Vector3 position,
            bool blue,
            float yaw)
        {
            GameObject prefab = ProductionPrefabs[spec.role];
            GameObject instance = PrefabUtility.InstantiatePrefab(prefab, parent) as GameObject;
            if (instance == null) throw new InvalidOperationException("Unable to instantiate production unit " + spec.role);
            instance.transform.position = position;
            instance.transform.rotation = Quaternion.Euler(0f, yaw, 0f);
            Material factionMaterial = blue ? Materials["Blue"] : Materials["Red"];
            Renderer[] renderers = instance.GetComponentsInChildren<Renderer>(true);
            ApplySharedMaterial(renderers, factionMaterial);

            Component presenter = GetPresenter(instance);
            SetEnumMemberIfPresent(presenter, "faction", blue ? "Blue" : "Red");
            SetMemberIfPresent(presenter, "characterRenderers", renderers);
            MethodInfo setter = presenter.GetType().GetMethod("SetFaction", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            if (setter != null && setter.GetParameters().Length == 1)
            {
                Type enumType = setter.GetParameters()[0].ParameterType;
                if (enumType.IsEnum) setter.Invoke(presenter, new[] { Enum.Parse(enumType, blue ? "Blue" : "Red", true) });
            }
            return instance;
        }

        private static Component GetPresenter(GameObject unit)
        {
            Type baseType = ResolveRequiredType(PresenterNamespace + ".UnitPresentation");
            Component presenter = unit.GetComponent(baseType);
            if (presenter == null) throw new InvalidOperationException(unit.name + " has no UnitPresentation component.");
            return presenter;
        }

        private static void AddCapture(
            GameObject root,
            Camera camera,
            IList<Component> allPresenters,
            IList<Component> validationPresenters,
            string sceneKind,
            int requestedUnitCount)
        {
            Type captureType = ResolveRequiredType(PresenterNamespace + ".V1CharacterEvidenceCapture");
            Component capture = root.AddComponent(captureType);
            SetMemberIfPresent(capture, "captureCamera", camera);
            SetMemberIfPresent(capture, "outputDirectory", GetEvidenceDirectory());
            SetComponentArrayIfPresent(capture, "lineupUnits", allPresenters);
            SetComponentArrayIfPresent(capture, "battleUnits", allPresenters);
            SetComponentArrayIfPresent(capture, "validationUnits", validationPresenters);
            SetMemberIfPresent(capture, "sceneKind", sceneKind);
            SetMemberIfPresent(capture, "requestedUnitCount", requestedUnitCount);
            SetMemberIfPresent(capture, "stressUnitCount", requestedUnitCount);
        }

        private static void BuildStage(Transform root, Vector3 fieldScale, bool lineup)
        {
            Transform stage = NewGroup("Stage", root);
            CreateBox("GrassField", stage, new Vector3(0f, -0.32f, 2f), fieldScale, Materials["Grass"]);
            CreateBox("EarthLane", stage, new Vector3(0f, 0.005f, 2f), new Vector3(fieldScale.x * 0.82f, 0.08f, lineup ? 7.2f : 5.0f), Materials["Earth"]);
            CreateBox("StoneEdgeNear", stage, new Vector3(0f, 0f, -fieldScale.z * 0.47f + 2f), new Vector3(fieldScale.x, 0.20f, 0.5f), Materials["Stone"]);
            CreateBox("StoneEdgeFar", stage, new Vector3(0f, 0f, fieldScale.z * 0.47f + 2f), new Vector3(fieldScale.x, 0.20f, 0.5f), Materials["Stone"]);

            RenderSettings.skybox = null;
            RenderSettings.ambientMode = AmbientMode.Flat;
            RenderSettings.ambientLight = new Color(0.62f, 0.68f, 0.72f);
            RenderSettings.fog = true;
            RenderSettings.fogMode = FogMode.ExponentialSquared;
            RenderSettings.fogColor = new Color(0.72f, 0.81f, 0.88f);
            RenderSettings.fogDensity = 0.008f;

            GameObject lightObject = new GameObject("Main Directional Light");
            lightObject.transform.SetParent(root);
            lightObject.transform.rotation = Quaternion.Euler(48f, -32f, 0f);
            Light light = lightObject.AddComponent<Light>();
            light.type = LightType.Directional;
            light.color = new Color(1f, 0.93f, 0.82f);
            light.intensity = 1.15f;
            light.shadows = LightShadows.Soft;
            light.shadowStrength = 0.72f;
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
            camera.backgroundColor = new Color(0.64f, 0.76f, 0.86f);
            camera.nearClipPlane = 0.1f;
            camera.farClipPlane = 100f;
            camera.allowHDR = false;
            camera.allowMSAA = true;
            return camera;
        }

        private static void ApplySharedMaterial(IEnumerable<Renderer> renderers, Material material)
        {
            foreach (Renderer renderer in renderers)
            {
                int slots = Mathf.Max(1, renderer.sharedMaterials.Length);
                renderer.sharedMaterials = Enumerable.Repeat(material, slots).ToArray();
                renderer.shadowCastingMode = ShadowCastingMode.On;
                renderer.receiveShadows = true;
            }
        }

        private static void ConfigureSourceModelReadWrite(bool readable)
        {
            foreach (string path in new[] { CharacterModelPath, CavalryModelPath })
            {
                ModelImporter importer = AssetImporter.GetAtPath(path) as ModelImporter;
                if (importer == null) throw new InvalidOperationException("Missing ModelImporter at " + path);
                if (importer.isReadable == readable) continue;
                importer.isReadable = readable;
                importer.SaveAndReimport();
            }
        }

        private static List<AnimationAudit> CreateAnimationAudits(CharacterSpec spec)
        {
            Dictionary<string, AnimationClip> clips = LoadRoleClips(spec);
            var result = new List<AnimationAudit>();
            foreach (KeyValuePair<string, AnimationClip> pair in clips)
            {
                result.Add(new AnimationAudit
                {
                    state = pair.Key,
                    path = AssetDatabase.GetAssetPath(pair.Value),
                    clip = pair.Value.name,
                    inPlace = pair.Key != "Walk" && pair.Key != "Run" || pair.Value.name.EndsWith("_rm", StringComparison.OrdinalIgnoreCase) == false,
                    loop = pair.Value.isLooping
                });
            }
            return result;
        }

        private static void WriteProductionAudit(IEnumerable<BuiltScene> scenes)
        {
            foreach (PrefabAudit prefab in PrefabAudits)
            {
                ModelImporter importer = AssetImporter.GetAtPath(prefab.sourceModel) as ModelImporter;
                prefab.sourceModelReadWriteEnabledAfterBuild = importer != null && importer.isReadable;
            }

            var audit = new ProductionAudit
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                packageSha256 = PackageSha256,
                licenseStatus = "USER_CONFIRMED_LICENSED_COPY",
                renderPipeline = GraphicsSettings.currentRenderPipeline != null ? GraphicsSettings.currentRenderPipeline.name : "NONE",
                srpBatcher = GraphicsSettings.useScriptableRenderPipelineBatching,
                blueMaterial = AssetDatabase.GetAssetPath(Materials["Blue"]),
                redMaterial = AssetDatabase.GetAssetPath(Materials["Red"]),
                baseAnimatorController = ControllersRoot + "/UnitAnimatorBase.controller",
                animatorStrategy = "One shared base state machine plus seven AnimatorOverrideController assets; mounted presentation retains its Generic rig.",
                rootMotionPolicy = "All production controllers use explicit in-place locomotion clips and every Animator has applyRootMotion=false.",
                blockAnimationStatus = "NO_DISTINCT_SOURCE_CLIP: the package contains no Block clip. The Block state currently reuses the shield-family idle pose and is explicitly a proxy.",
                lodStrategy = "LOD0 keeps the selected source body/head/equipment renderers. LOD1 is a real single-SkinnedMeshRenderer editor-time bake sharing the same atlas; the goal is renderer reduction, not aggressive polygon reduction.",
                readWriteDisabledModels = new[] { CharacterModelPath, CavalryModelPath },
                prefabs = PrefabAudits,
                notes = "All inactive customization objects were physically removed after a complete prefab unpack. No production prefab is a source-prefab variant. Only the two visual source FBXs referenced by the seven production prefabs had Read/Write disabled, after LOD mesh generation. Animation FBXs were not bulk modified."
            };
            foreach (BuiltScene scene in scenes)
            {
                audit.scenes.Add(new SceneAudit
                {
                    name = Path.GetFileNameWithoutExtension(scene.path),
                    path = scene.path,
                    unitCount = scene.units,
                    blueUnits = scene.blue,
                    redUnits = scene.red
                });
            }
            File.WriteAllText(Path.Combine(GetEvidenceDirectory(), "TOONY_PEOPLE_V1_PRODUCTION_AUDIT.json"), JsonUtility.ToJson(audit, true));
        }

        private static string[] GetScenePaths()
        {
            return new[] { LineupScenePath, BattleScenePath, Stress20ScenePath, Stress50ScenePath, Stress100ScenePath };
        }

        private static void ResetGeneratedAssets()
        {
            if (AssetDatabase.IsValidFolder(GeneratedRoot)) AssetDatabase.DeleteAsset(GeneratedRoot);
            AssetDatabase.Refresh();
            EnsureDirectory(GeneratedRoot);
            EnsureDirectory(MaterialsRoot);
            EnsureDirectory(ControllersRoot);
            EnsureDirectory(MeshesRoot);
            EnsureDirectory(PrefabsRoot);
            EnsureDirectory(ScenesRoot);
            EnsureDirectory(SettingsRoot);
        }

        private static void EnsureDirectory(string assetPath)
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

        private static Type ResolveRequiredType(params string[] fullNames)
        {
            foreach (Assembly assembly in AppDomain.CurrentDomain.GetAssemblies())
            {
                foreach (string fullName in fullNames)
                {
                    Type type = assembly.GetType(fullName, false);
                    if (type != null) return type;
                }
            }
            throw new TypeLoadException("Required runtime type is missing: " + string.Join(" or ", fullNames));
        }

        private static void SetMemberIfPresent(object target, string name, object value)
        {
            if (target == null) return;
            const BindingFlags flags = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
            FieldInfo field = target.GetType().GetField(name, flags);
            if (field != null && (value == null || field.FieldType.IsInstanceOfType(value)))
            {
                field.SetValue(target, value);
                return;
            }
            PropertyInfo property = target.GetType().GetProperty(name, flags);
            if (property != null && property.CanWrite && (value == null || property.PropertyType.IsInstanceOfType(value)))
            {
                property.SetValue(target, value);
            }
        }

        private static void SetEnumMemberIfPresent(object target, string name, string enumName)
        {
            if (target == null) return;
            const BindingFlags flags = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
            FieldInfo field = target.GetType().GetField(name, flags);
            if (field != null && field.FieldType.IsEnum)
            {
                field.SetValue(target, Enum.Parse(field.FieldType, enumName, true));
                return;
            }
            PropertyInfo property = target.GetType().GetProperty(name, flags);
            if (property != null && property.CanWrite && property.PropertyType.IsEnum)
            {
                property.SetValue(target, Enum.Parse(property.PropertyType, enumName, true));
            }
        }

        private static void SetComponentArrayIfPresent(Component target, string name, IList<Component> values)
        {
            if (target == null) return;
            const BindingFlags flags = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
            FieldInfo field = target.GetType().GetField(name, flags);
            if (field != null && field.FieldType.IsArray)
            {
                Type elementType = field.FieldType.GetElementType();
                Array array = Array.CreateInstance(elementType, values.Count);
                for (int index = 0; index < values.Count; index++) array.SetValue(values[index], index);
                field.SetValue(target, array);
                return;
            }
            PropertyInfo property = target.GetType().GetProperty(name, flags);
            if (property != null && property.CanWrite && property.PropertyType.IsArray)
            {
                Type elementType = property.PropertyType.GetElementType();
                Array array = Array.CreateInstance(elementType, values.Count);
                for (int index = 0; index < values.Count; index++) array.SetValue(values[index], index);
                property.SetValue(target, array);
            }
        }

        private static int GetDepth(Transform item)
        {
            int depth = 0;
            while (item.parent != null)
            {
                depth++;
                item = item.parent;
            }
            return depth;
        }

        private static Transform FindFirst(Transform root, string name)
        {
            return root.GetComponentsInChildren<Transform>(true).FirstOrDefault(item => item.name == name);
        }

        private static Mesh GetRendererMesh(Renderer renderer)
        {
            if (renderer is SkinnedMeshRenderer skinned) return skinned.sharedMesh;
            MeshFilter filter = renderer.GetComponent<MeshFilter>();
            return filter != null ? filter.sharedMesh : null;
        }

        private static int GetTriangleCount(Renderer renderer)
        {
            Mesh mesh = GetRendererMesh(renderer);
            if (mesh == null) return 0;
            int triangles = 0;
            for (int index = 0; index < mesh.subMeshCount; index++) triangles += (int)mesh.GetIndexCount(index) / 3;
            return triangles;
        }

        private static Transform NewGroup(string name, Transform parent)
        {
            var group = new GameObject(name);
            group.transform.SetParent(parent);
            return group.transform;
        }

        private static GameObject CreateBox(string name, Transform parent, Vector3 position, Vector3 scale, Material material)
        {
            GameObject item = GameObject.CreatePrimitive(PrimitiveType.Cube);
            item.name = name;
            item.transform.SetParent(parent);
            item.transform.position = position;
            item.transform.localScale = scale;
            ApplyPrimitiveMaterial(item, material);
            return item;
        }

        private static GameObject CreateCylinder(string name, Transform parent, Vector3 position, Vector3 scale, Material material)
        {
            GameObject item = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            item.name = name;
            item.transform.SetParent(parent);
            item.transform.position = position;
            item.transform.localScale = scale;
            ApplyPrimitiveMaterial(item, material);
            return item;
        }

        private static void ApplyPrimitiveMaterial(GameObject item, Material material)
        {
            Renderer renderer = item.GetComponent<Renderer>();
            renderer.sharedMaterial = material;
            renderer.shadowCastingMode = ShadowCastingMode.On;
            renderer.receiveShadows = true;
            Collider collider = item.GetComponent<Collider>();
            if (collider != null) UnityEngine.Object.DestroyImmediate(collider);
        }

        private static void SetSerializedBool(SerializedObject serialized, string propertyName, bool value)
        {
            SerializedProperty property = serialized.FindProperty(propertyName);
            if (property != null) property.boolValue = value;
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
                "toonypeople-v1-character-production"));
            Directory.CreateDirectory(directory);
            return directory;
        }
    }
}
