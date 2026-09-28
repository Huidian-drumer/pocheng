using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Unity.Profiling;
using UnityEngine;
using UnityEngine.Profiling;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace StrategyDefense.ToonyPeopleProduction
{
    [Flags]
    public enum V1EvidenceMode
    {
        None = 0,
        Lineup = 1,
        Battle = 2,
        Validation = 4,
        Stress = 8,
        All = Lineup | Battle | Validation | Stress
    }

    /// <summary>
    /// Runtime-only evidence harness for the V1 production character pipeline.
    /// It never changes gameplay state: it drives presentation prefabs directly in
    /// dedicated lineup, battle and stress scenes.
    /// </summary>
    public sealed class V1CharacterEvidenceCapture : MonoBehaviour
    {
        [Serializable]
        private sealed class AnimationValidation
        {
            public string role;
            public string character;
            public string state;
            public string clip;
            public float clipLength;
            public float observedSeconds;
            public int sampledFrames;
            public float rootDisplacement;
            public float maximumBoundsExtent;
            public bool finitePose;
            public bool animatorStateReached;
            public int missingMaterialSlots;
            public bool allMaterialsUrp;
            public bool automatedGatePassed;
            public string clippingEvidence;
            public string visualReview;
        }

        [Serializable]
        private sealed class AnimationValidationDocument
        {
            public string capturedAt;
            public string engineVersion;
            public string scene;
            public int expectedRoleCount;
            public int actualRoleCount;
            public int expectedCheckCount;
            public int actualCheckCount;
            public int automatedPassCount;
            public int automatedFailCount;
            public string clippingGateBoundary;
            public List<AnimationValidation> checks = new List<AnimationValidation>();
        }

        [Serializable]
        private sealed class CounterMetric
        {
            public bool available;
            public float mean;
            public long last;
            public long maximum;
            public int validSamples;
            public string display;
        }

        [Serializable]
        private sealed class PerformanceSample
        {
            public string capturedAt;
            public string engineVersion;
            public string platform;
            public string graphicsDevice;
            public string graphicsApi;
            public string renderPipeline;
            public string scene;
            public int requestedUnitCount;
            public int actualUnitCount;
            public int warmupFrames;
            public int sampleFrames;
            public float sampleSeconds;
            public float fps;
            public float averageFrameMS;
            public float p95FrameMS;
            public float p99FrameMS;
            public float mainThreadMS;
            public float renderThreadMS;
            public float allocatedMemoryMB;
            public float reservedMemoryMB;
            public float monoUsedMemoryMB;
            public float referencedTextureMemoryMB;
            public float allLoadedTextureMemoryMB;
            public int activeRendererCount;
            public int visibleRendererCount;
            public int skinnedRendererCount;
            public int animatorCount;
            public int enabledAnimatorCount;
            public int uniqueMaterialCount;
            public int uniqueTextureCount;
            public int uniqueMeshTriangles;
            public int instancedMeshTriangles;
            public int nearAnimationTierCount;
            public int midAnimationTierCount;
            public int farAnimationTierCount;
            public CounterMetric batches;
            public CounterMetric setPassCalls;
            public CounterMetric gpuTriangles;
            public CounterMetric gpuVertices;
            public string unavailableCounterValue;
            public string notes;
        }

        [Serializable]
        private sealed class CaptureSummary
        {
            public string capturedAt;
            public string engineVersion;
            public string platform;
            public string scene;
            public string sceneKind;
            public string outputDirectory;
            public List<string> screenshots = new List<string>();
            public List<string> evidenceFiles = new List<string>();
            public string status;
        }

        private sealed class RecorderSet : IDisposable
        {
            public ProfilerRecorder batches;
            public ProfilerRecorder setPass;
            public ProfilerRecorder triangles;
            public ProfilerRecorder vertices;
            public ProfilerRecorder mainThread;
            public ProfilerRecorder renderThread;

            public RecorderSet()
            {
                batches = StartRecorder(ProfilerCategory.Render, "Batches Count");
                setPass = StartRecorder(ProfilerCategory.Render, "SetPass Calls Count");
                triangles = StartRecorder(ProfilerCategory.Render, "Triangles Count");
                vertices = StartRecorder(ProfilerCategory.Render, "Vertices Count");
                mainThread = StartRecorder(ProfilerCategory.Internal, "Main Thread", 15);
                renderThread = StartRecorder(ProfilerCategory.Internal, "Render Thread", 15);
            }

            public void Dispose()
            {
                DisposeRecorder(ref batches);
                DisposeRecorder(ref setPass);
                DisposeRecorder(ref triangles);
                DisposeRecorder(ref vertices);
                DisposeRecorder(ref mainThread);
                DisposeRecorder(ref renderThread);
            }
        }

        [Header("Scene contract")]
        public string sceneKind = "LINEUP";
        public int requestedUnitCount;
        public int stressUnitCount = 100;
        public V1EvidenceMode captureMode = V1EvidenceMode.None;
        public bool runOnStart = true;
        public bool quitWhenComplete;
        public bool showBenchmarkOverlay = true;

        [Header("References populated by the production builder")]
        public Camera captureCamera;
        public string outputDirectory;
        public UnitPresentation[] lineupUnits = Array.Empty<UnitPresentation>();
        public UnitPresentation[] battleUnits = Array.Empty<UnitPresentation>();
        public UnitPresentation[] validationUnits = Array.Empty<UnitPresentation>();
        public UnitPresentation[] stressUnits = Array.Empty<UnitPresentation>();
        public UnitPresentation[] stressPrefabs = Array.Empty<UnitPresentation>();
        public Transform stressRoot;

        [Header("Capture presets")]
        public Vector3 lineupCameraPosition = new Vector3(11.8f, 13.2f, -18.5f);
        public Vector3 lineupCameraTarget = new Vector3(0f, 1.4f, 1.8f);
        public float lineupOrthographicSize = 7.8f;
        public Vector3 closeCameraPosition = new Vector3(7.0f, 6.4f, -10.5f);
        public Vector3 closeCameraTarget = new Vector3(0f, 1.15f, -1.0f);
        public float closeOrthographicSize = 4.3f;
        public Vector3 battleCameraPosition = new Vector3(12.5f, 14.5f, -19.5f);
        public Vector3 battleCameraTarget = new Vector3(0f, 1.0f, 1.5f);
        public float battleOrthographicSize = 8.8f;
        public Vector3 clippingCameraOffset = new Vector3(3.4f, 2.6f, -5.2f);
        public Vector3 clippingTargetOffset = new Vector3(0f, 1.0f, 0f);
        public float clippingOrthographicSize = 2.15f;

        [Header("Validation")]
        public bool captureClippingTriptychs = true;
        public int clippingTileSize = 400;
        public float loopValidationSeconds = 1.25f;
        public float maximumOneShotValidationSeconds = 3.0f;

        [Header("Stress benchmark")]
        public int[] stressCounts = { 20, 50, 100 };
        public int stressColumns = 10;
        public float stressSpacing = 1.85f;
        public int warmupFrames = 180;
        public int sampleFrames = 300;

        private readonly List<UnitPresentation> runtimeStressInstances = new List<UnitPresentation>();
        private bool captureRunning;
        private string overlayStatus = "Ready";
        private int overlayUnitCount;
        private float overlayFps;
        private float overlayFrameAccumulator;
        private int overlayFrameCount;
        private static bool sceneRouteAttempted;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void RouteCommandLineScene()
        {
            if (sceneRouteAttempted) return;
            sceneRouteAttempted = true;
            string targetScene = ReadStringArgument("-v1Scene", string.Empty);
            if (string.IsNullOrWhiteSpace(targetScene)) return;
            Scene current = SceneManager.GetActiveScene();
            if (string.Equals(current.name, targetScene, StringComparison.OrdinalIgnoreCase)) return;
            if (!Application.CanStreamedLevelBeLoaded(targetScene))
            {
                Debug.LogError("[V1_CHARACTER_SCENE_ROUTE] Scene is not present in Build Settings: " + targetScene);
                return;
            }
            Debug.Log("[V1_CHARACTER_SCENE_ROUTE] " + current.name + " -> " + targetScene);
            SceneManager.LoadScene(targetScene, LoadSceneMode.Single);
        }

        private IEnumerator Start()
        {
            V1EvidenceMode mode = ResolveRequestedMode();
            if (!runOnStart && mode == V1EvidenceMode.None)
            {
                enabled = false;
                yield break;
            }
            if (mode == V1EvidenceMode.None) mode = InferModeFromSceneKind();

            captureRunning = true;
            Application.targetFrameRate = 60;
            QualitySettings.vSyncCount = 0;
            GraphicsSettings.useScriptableRenderPipelineBatching = true;
            EnsureReferences();
            outputDirectory = ResolveOutputDirectory(outputDirectory);
            Directory.CreateDirectory(outputDirectory);

            var summary = new CaptureSummary
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                platform = Application.platform.ToString(),
                scene = SceneManager.GetActiveScene().name,
                sceneKind = sceneKind,
                outputDirectory = outputDirectory,
                status = "RUNNING"
            };

            yield return null;
            yield return new WaitForSecondsRealtime(0.75f);

            if ((mode & V1EvidenceMode.Lineup) != 0)
            {
                overlayStatus = "Capturing lineup";
                yield return CaptureLineup(summary);
            }
            if ((mode & V1EvidenceMode.Validation) != 0)
            {
                overlayStatus = "Validating six animation states";
                yield return ValidateSixStates(summary);
            }
            if ((mode & V1EvidenceMode.Battle) != 0)
            {
                overlayStatus = "Capturing battle test";
                yield return CaptureBattle(summary);
            }
            if ((mode & V1EvidenceMode.Stress) != 0)
            {
                int commandLineCount = ReadIntArgument("-unitCount", 0);
                int explicitCount = commandLineCount > 0
                    ? commandLineCount
                    : requestedUnitCount > 0
                        ? requestedUnitCount
                        : stressUnitCount;
                int[] counts = explicitCount > 0 ? new[] { explicitCount } : stressCounts;
                foreach (int count in counts.Where(value => value > 0).Distinct())
                {
                    overlayStatus = "Benchmarking " + count + " units";
                    yield return RunStressSample(count, summary);
                }
            }

            summary.status = "COMPLETE";
            string summaryPath = Path.Combine(outputDirectory, "V1_CHARACTER_CAPTURE_SUMMARY_" + SafeFileName(SceneManager.GetActiveScene().name) + ".json");
            File.WriteAllText(summaryPath, JsonUtility.ToJson(summary, true));
            Debug.Log("[V1_CHARACTER_CAPTURE_COMPLETE] " + summaryPath);
            overlayStatus = "Complete";
            captureRunning = false;

            if (quitWhenComplete || HasArgument("-v1QuitWhenComplete"))
            {
                yield return null;
                Application.Quit(0);
            }
        }

        private void Update()
        {
            overlayFrameAccumulator += Time.unscaledDeltaTime;
            overlayFrameCount++;
            if (overlayFrameAccumulator >= 0.5f)
            {
                overlayFps = overlayFrameAccumulator > 0f ? overlayFrameCount / overlayFrameAccumulator : 0f;
                overlayFrameAccumulator = 0f;
                overlayFrameCount = 0;
            }
        }

        private void OnGUI()
        {
            if (!showBenchmarkOverlay || !string.Equals(sceneKind, "STRESS", StringComparison.OrdinalIgnoreCase)) return;
            GUI.Box(new Rect(16f, 16f, 310f, 150f), "V1 Character Stress Test");
            GUI.Label(new Rect(30f, 46f, 280f, 22f), "Units: " + overlayUnitCount + "   FPS: " + overlayFps.ToString("F1"));
            GUI.Label(new Rect(30f, 70f, 280f, 22f), overlayStatus);
            GUI.enabled = !captureRunning;
            if (GUI.Button(new Rect(30f, 105f, 82f, 34f), "20 Units")) StartCoroutine(RunInteractiveStress(20));
            if (GUI.Button(new Rect(120f, 105f, 82f, 34f), "50 Units")) StartCoroutine(RunInteractiveStress(50));
            if (GUI.Button(new Rect(210f, 105f, 82f, 34f), "100 Units")) StartCoroutine(RunInteractiveStress(100));
            GUI.enabled = true;
        }

        private IEnumerator RunInteractiveStress(int count)
        {
            captureRunning = true;
            overlayStatus = "Benchmarking " + count + " units";
            var summary = new CaptureSummary
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                platform = Application.platform.ToString(),
                scene = SceneManager.GetActiveScene().name,
                sceneKind = sceneKind,
                outputDirectory = outputDirectory,
                status = "RUNNING"
            };
            yield return RunStressSample(count, summary);
            overlayStatus = "Complete: " + count + " units";
            captureRunning = false;
        }

        private IEnumerator CaptureLineup(CaptureSummary summary)
        {
            UnitPresentation[] units = ResolveActiveUnits(lineupUnits);
            SetEvidenceControl(units, true);

            ApplyPosePattern(units, new[] { UnitAnimationState.Idle, UnitAnimationState.Walk, UnitAnimationState.Run }, 0.28f);
            yield return CapturePreset("01_V1_CHARACTER_LINEUP.png", lineupCameraPosition, lineupCameraTarget, lineupOrthographicSize, 1600, 900, summary);

            ApplyPosePattern(units, new[]
            {
                UnitAnimationState.Idle,
                UnitAnimationState.Walk,
                UnitAnimationState.Run,
                UnitAnimationState.Attack,
                UnitAnimationState.Hit,
                UnitAnimationState.Death
            }, 0.52f);
            yield return CapturePreset("02_V1_CHARACTER_CLOSE.png", closeCameraPosition, closeCameraTarget, closeOrthographicSize, 1600, 900, summary);

            ApplyPosePattern(units, new[] { UnitAnimationState.Idle, UnitAnimationState.Walk, UnitAnimationState.Attack }, 0.38f);
            yield return CapturePreset("03_V1_CHARACTER_MOBILE_1280x720.png", lineupCameraPosition, lineupCameraTarget, lineupOrthographicSize, 1280, 720, summary);
            SetEvidenceControl(units, false);
        }

        private IEnumerator CaptureBattle(CaptureSummary summary)
        {
            UnitPresentation[] units = ResolveActiveUnits(battleUnits);
            SetEvidenceControl(units, true);
            ApplyPosePattern(units, new[] { UnitAnimationState.Idle, UnitAnimationState.Walk, UnitAnimationState.Attack }, 0.42f);
            yield return CapturePreset("04_V1_CHARACTER_BATTLE.png", battleCameraPosition, battleCameraTarget, battleOrthographicSize, 1600, 900, summary);
            SetEvidenceControl(units, false);
        }

        private IEnumerator CapturePreset(string fileName, Vector3 position, Vector3 target, float orthographicSize, int width, int height, CaptureSummary summary)
        {
            if (captureCamera == null) yield break;
            captureCamera.transform.position = position;
            captureCamera.transform.rotation = Quaternion.LookRotation((target - position).normalized, Vector3.up);
            captureCamera.orthographic = true;
            captureCamera.orthographicSize = orthographicSize;
            Screen.SetResolution(width, height, false);
            yield return null;
            yield return null;
            string path = Path.Combine(outputDirectory, fileName);
            CaptureCamera(captureCamera, path, width, height);
            summary.screenshots.Add(fileName);
            Debug.Log("[V1_CHARACTER_SCREENSHOT] " + path);
        }

        private IEnumerator ValidateSixStates(CaptureSummary summary)
        {
            UnitPresentation[] candidates = ResolveActiveUnits(validationUnits);
            UnitPresentation[] representatives = candidates
                .Where(unit => unit != null)
                .GroupBy(unit => unit.role)
                .Select(group => group.First())
                .OrderBy(unit => (int)unit.role)
                .ToArray();
            var document = new AnimationValidationDocument
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                scene = SceneManager.GetActiveScene().name,
                expectedRoleCount = 7,
                actualRoleCount = representatives.Length,
                expectedCheckCount = 42,
                clippingGateBoundary = "Automated checks prove state reachability, finite transforms/bounds, in-place root stability and material validity. They do not prove absence of mesh intersection; the generated triptychs require human visual review before PASS."
            };

            UnitAnimationState[] states =
            {
                UnitAnimationState.Idle,
                UnitAnimationState.Walk,
                UnitAnimationState.Run,
                UnitAnimationState.Attack,
                UnitAnimationState.Hit,
                UnitAnimationState.Death
            };

            foreach (UnitPresentation unit in representatives)
            {
                unit.SetAutomaticDistanceUpdates(false);
                if (unit.animator == null) continue;
                unit.animator.applyRootMotion = false;
                unit.animator.speed = 1f;

                foreach (UnitAnimationState state in states)
                {
                    Vector3 startPosition = unit.transform.position;
                    unit.PlayState(state, 0f);
                    unit.animator.Update(0f);
                    bool stateReached = unit.IsAnimationStateActive(state);
                    AnimationClip clip = GetCurrentClip(unit.animator);
                    float clipLength = clip != null ? clip.length : 0f;
                    float requestedDuration = state == UnitAnimationState.Idle || state == UnitAnimationState.Walk || state == UnitAnimationState.Run
                        ? Mathf.Max(loopValidationSeconds, Mathf.Min(clipLength, 2f))
                        : Mathf.Clamp(clipLength + 0.05f, 0.5f, maximumOneShotValidationSeconds);

                    float elapsed = 0f;
                    int frames = 0;
                    float maximumExtent = 0f;
                    bool finitePose = true;
                    while (elapsed < requestedDuration)
                    {
                        yield return null;
                        elapsed += Time.unscaledDeltaTime;
                        frames++;
                        stateReached |= unit.IsAnimationStateActive(state);
                        Bounds bounds = CalculateBounds(unit.gameObject);
                        maximumExtent = Mathf.Max(maximumExtent, bounds.extents.magnitude);
                        finitePose &= IsFinite(bounds.center) && IsFinite(bounds.extents) && bounds.extents.magnitude < 50f;
                        finitePose &= HasFiniteTransforms(unit.transform);
                    }

                    Renderer[] renderers = GetUnitRenderers(unit);
                    int missingSlots = renderers.Sum(renderer => renderer.sharedMaterials.Count(material => material == null));
                    Material[] assignedMaterials = renderers.SelectMany(renderer => renderer.sharedMaterials)
                        .Where(material => material != null)
                        .ToArray();
                    bool allUrp = renderers.Length > 0 && assignedMaterials.Length > 0 && assignedMaterials
                        .All(material => material.shader != null && material.shader.name.StartsWith("Universal Render Pipeline/", StringComparison.Ordinal));
                    float rootDisplacement = Vector3.Distance(startPosition, unit.transform.position);
                    string clippingRelativePath = string.Empty;
                    if (captureClippingTriptychs && captureCamera != null)
                    {
                        clippingRelativePath = Path.Combine("clipping", "CLIP_" + ((int)unit.role + 1).ToString("00") + "_" + unit.role + "_" + state + ".png");
                        string clippingPath = Path.Combine(outputDirectory, clippingRelativePath);
                        Directory.CreateDirectory(Path.GetDirectoryName(clippingPath) ?? outputDirectory);
                        CaptureClippingTriptych(unit, state, clippingPath);
                    }

                    bool automatedPass = stateReached && finitePose && rootDisplacement <= 0.01f && missingSlots == 0 && allUrp;
                    document.checks.Add(new AnimationValidation
                    {
                        role = unit.role.ToString(),
                        character = unit.name,
                        state = state.ToString(),
                        clip = clip != null ? clip.name : "NOT_AVAILABLE",
                        clipLength = clipLength,
                        observedSeconds = elapsed,
                        sampledFrames = frames,
                        rootDisplacement = rootDisplacement,
                        maximumBoundsExtent = maximumExtent,
                        finitePose = finitePose,
                        animatorStateReached = stateReached,
                        missingMaterialSlots = missingSlots,
                        allMaterialsUrp = allUrp,
                        automatedGatePassed = automatedPass,
                        clippingEvidence = clippingRelativePath.Replace('\\', '/'),
                        visualReview = "PENDING_HUMAN_REVIEW"
                    });
                }
                unit.animator.speed = 1f;
            }

            document.actualCheckCount = document.checks.Count;
            document.automatedPassCount = document.checks.Count(check => check.automatedGatePassed);
            document.automatedFailCount = document.checks.Count - document.automatedPassCount;
            string path = Path.Combine(outputDirectory, "V1_CHARACTER_ANIMATION_CLIPPING_VALIDATION.json");
            File.WriteAllText(path, JsonUtility.ToJson(document, true));
            summary.evidenceFiles.Add(Path.GetFileName(path));
            Debug.Log("[V1_CHARACTER_VALIDATION] " + path);
        }

        private IEnumerator RunStressSample(int count, CaptureSummary summary)
        {
            UnitPresentation[] units = PrepareStressPopulation(count);
            overlayUnitCount = units.Length;
            foreach (UnitPresentation unit in units)
            {
                unit.SetAutomaticDistanceUpdates(true);
                unit.distanceCamera = captureCamera;
            }
            ApplyPosePattern(units, new[] { UnitAnimationState.Idle, UnitAnimationState.Walk, UnitAnimationState.Run, UnitAnimationState.Attack }, 0.17f);
            foreach (UnitPresentation unit in units)
            {
                unit.SetAutomaticDistanceUpdates(true);
                if (unit.animator != null) unit.animator.speed = 1f;
            }

            for (int frame = 0; frame < warmupFrames; frame++) yield return null;

            var frameTimes = new List<float>(sampleFrames);
            var batchValues = new List<long>(sampleFrames);
            var setPassValues = new List<long>(sampleFrames);
            var triangleValues = new List<long>(sampleFrames);
            var vertexValues = new List<long>(sampleFrames);
            var mainThreadValues = new List<long>(sampleFrames);
            var renderThreadValues = new List<long>(sampleFrames);
            float elapsed = 0f;

            using (var recorders = new RecorderSet())
            {
                for (int frame = 0; frame < sampleFrames; frame++)
                {
                    yield return null;
                    float delta = Mathf.Max(0.000001f, Time.unscaledDeltaTime);
                    elapsed += delta;
                    frameTimes.Add(delta * 1000f);
                    AddPositive(recorders.batches, batchValues);
                    AddPositive(recorders.setPass, setPassValues);
                    AddPositive(recorders.triangles, triangleValues);
                    AddPositive(recorders.vertices, vertexValues);
                    AddPositive(recorders.mainThread, mainThreadValues);
                    AddPositive(recorders.renderThread, renderThreadValues);
                }

                PerformanceSample sample = BuildPerformanceSample(
                    count,
                    units,
                    elapsed,
                    frameTimes,
                    batchValues,
                    setPassValues,
                    triangleValues,
                    vertexValues,
                    mainThreadValues,
                    renderThreadValues);
                string fileName = "V1_CHARACTER_PERFORMANCE_" + count + ".json";
                string path = Path.Combine(outputDirectory, fileName);
                File.WriteAllText(path, JsonUtility.ToJson(sample, true));
                summary.evidenceFiles.Add(fileName);
                Debug.Log("[V1_CHARACTER_STRESS] " + path);
            }
        }

        private PerformanceSample BuildPerformanceSample(
            int requestedCount,
            UnitPresentation[] units,
            float elapsed,
            List<float> frameTimes,
            List<long> batchValues,
            List<long> setPassValues,
            List<long> triangleValues,
            List<long> vertexValues,
            List<long> mainThreadValues,
            List<long> renderThreadValues)
        {
            Renderer[] renderers = units.SelectMany(GetUnitRenderers)
                .Where(renderer => renderer != null && renderer.enabled && renderer.gameObject.activeInHierarchy)
                .Distinct()
                .ToArray();
            Plane[] planes = captureCamera != null ? GeometryUtility.CalculateFrustumPlanes(captureCamera) : Array.Empty<Plane>();
            int visible = captureCamera != null
                ? renderers.Count(renderer => renderer.isVisible && GeometryUtility.TestPlanesAABB(planes, renderer.bounds))
                : -1;
            Material[] materials = renderers.SelectMany(renderer => renderer.sharedMaterials).Where(material => material != null).Distinct().ToArray();
            Texture[] textures = materials.Select(material => material.mainTexture).Where(texture => texture != null).Distinct().ToArray();
            Mesh[] instanceMeshes = renderers.Select(GetRendererMesh).Where(mesh => mesh != null).ToArray();
            Mesh[] uniqueMeshes = instanceMeshes.Distinct().ToArray();
            Animator[] animators = units.Select(unit => unit.animator).Where(animator => animator != null).Distinct().ToArray();

            CounterMetric mainThread = CreateNanosecondMetric(mainThreadValues);
            CounterMetric renderThread = CreateNanosecondMetric(renderThreadValues);
            return new PerformanceSample
            {
                capturedAt = DateTime.Now.ToString("O"),
                engineVersion = Application.unityVersion,
                platform = Application.platform.ToString(),
                graphicsDevice = SystemInfo.graphicsDeviceName,
                graphicsApi = SystemInfo.graphicsDeviceType.ToString(),
                renderPipeline = GraphicsSettings.currentRenderPipeline != null ? GraphicsSettings.currentRenderPipeline.name : "Built-in",
                scene = SceneManager.GetActiveScene().name,
                requestedUnitCount = requestedCount,
                actualUnitCount = units.Length,
                warmupFrames = warmupFrames,
                sampleFrames = frameTimes.Count,
                sampleSeconds = elapsed,
                fps = elapsed > 0f ? frameTimes.Count / elapsed : -1f,
                averageFrameMS = frameTimes.Count > 0 ? frameTimes.Average() : -1f,
                p95FrameMS = Percentile(frameTimes, 0.95f),
                p99FrameMS = Percentile(frameTimes, 0.99f),
                mainThreadMS = mainThread.available ? mainThread.mean : -1f,
                renderThreadMS = renderThread.available ? renderThread.mean : -1f,
                allocatedMemoryMB = ToMB(Profiler.GetTotalAllocatedMemoryLong()),
                reservedMemoryMB = ToMB(Profiler.GetTotalReservedMemoryLong()),
                monoUsedMemoryMB = ToMB(Profiler.GetMonoUsedSizeLong()),
                referencedTextureMemoryMB = ToMB(textures.Sum(texture => Profiler.GetRuntimeMemorySizeLong(texture))),
                allLoadedTextureMemoryMB = ToMB(CalculateAllLoadedTextureMemory()),
                activeRendererCount = renderers.Length,
                visibleRendererCount = visible,
                skinnedRendererCount = renderers.OfType<SkinnedMeshRenderer>().Count(),
                animatorCount = animators.Length,
                enabledAnimatorCount = animators.Count(animator => animator.enabled),
                uniqueMaterialCount = materials.Length,
                uniqueTextureCount = textures.Length,
                uniqueMeshTriangles = uniqueMeshes.Sum(GetTriangleCount),
                instancedMeshTriangles = instanceMeshes.Sum(GetTriangleCount),
                nearAnimationTierCount = units.Count(unit => unit.CurrentDistanceTier == AnimationDistanceTier.Near),
                midAnimationTierCount = units.Count(unit => unit.CurrentDistanceTier == AnimationDistanceTier.Mid),
                farAnimationTierCount = units.Count(unit => unit.CurrentDistanceTier == AnimationDistanceTier.Far),
                batches = CreateLongMetric(batchValues),
                setPassCalls = CreateLongMetric(setPassValues),
                gpuTriangles = CreateLongMetric(triangleValues),
                gpuVertices = CreateLongMetric(vertexValues),
                unavailableCounterValue = "available=false / display=NOT_AVAILABLE",
                notes = "Standalone samples use production prefabs only. FPS is measured over all sample frames; p95/p99 are frame-time percentiles. Main/render thread values are means of positive ProfilerRecorder samples. Referenced texture memory counts only textures bound by active unit shared materials; all-loaded texture memory is reported separately. Rendering counters remain NOT_AVAILABLE when the platform exposes no reliable positive value."
            };
        }

        private UnitPresentation[] PrepareStressPopulation(int count)
        {
            bool isStressScene = sceneKind.IndexOf("STRESS", StringComparison.OrdinalIgnoreCase) >= 0;
            UnitPresentation[] authored = stressUnits != null && stressUnits.Length > 0
                ? stressUnits.Where(unit => unit != null).ToArray()
                : isStressScene
                    ? FindObjectsOfType<UnitPresentation>(true).Where(unit => unit != null).ToArray()
                    : FindObjectsOfType<UnitPresentation>(true)
                        .Where(unit => !lineupUnits.Contains(unit) && !battleUnits.Contains(unit))
                        .ToArray();

            if (authored.Length >= count)
            {
                for (int index = 0; index < authored.Length; index++) authored[index].gameObject.SetActive(index < count);
                UnitPresentation[] selected = authored.Take(count).ToArray();
                ArrangeStressUnits(selected);
                return selected;
            }

            foreach (UnitPresentation instance in runtimeStressInstances)
            {
                if (instance != null) Destroy(instance.gameObject);
            }
            runtimeStressInstances.Clear();

            UnitPresentation[] prefabs = stressPrefabs != null
                ? stressPrefabs.Where(prefab => prefab != null).ToArray()
                : Array.Empty<UnitPresentation>();
            if (prefabs.Length == 0)
            {
                Debug.LogError("[V1_CHARACTER_STRESS] No authored population or stress prefabs are available.");
                return authored.Where(unit => unit.gameObject.activeInHierarchy).Take(count).ToArray();
            }

            Transform parent = stressRoot != null ? stressRoot : transform;
            for (int index = 0; index < count; index++)
            {
                UnitPresentation instance = Instantiate(prefabs[index % prefabs.Length], parent);
                instance.name = "Stress_" + (index + 1).ToString("000") + "_" + instance.role;
                runtimeStressInstances.Add(instance);
            }
            UnitPresentation[] result = runtimeStressInstances.ToArray();
            ArrangeStressUnits(result);
            return result;
        }

        private void ArrangeStressUnits(UnitPresentation[] units)
        {
            int columns = Mathf.Max(1, stressColumns);
            int rows = Mathf.CeilToInt(units.Length / (float)columns);
            for (int index = 0; index < units.Length; index++)
            {
                int column = index % columns;
                int row = index / columns;
                units[index].transform.localPosition = new Vector3(
                    (column - (columns - 1) * 0.5f) * stressSpacing,
                    0f,
                    (row - (rows - 1) * 0.5f) * stressSpacing);
                units[index].transform.localRotation = Quaternion.Euler(0f, row < rows / 2f ? 180f : 0f, 0f);
                units[index].SetFaction(index < units.Length / 2 ? FactionVisual.Blue : FactionVisual.Red);
                units[index].gameObject.SetActive(true);
            }
        }

        private void CaptureClippingTriptych(UnitPresentation subject, UnitAnimationState state, string path)
        {
            Renderer[] allCharacterRenderers = FindObjectsOfType<UnitPresentation>(true)
                .SelectMany(GetUnitRenderers)
                .Where(renderer => renderer != null)
                .Distinct()
                .ToArray();
            var rendererStates = allCharacterRenderers.ToDictionary(renderer => renderer, renderer => renderer.enabled);
            HashSet<Renderer> subjectRenderers = new HashSet<Renderer>(GetUnitRenderers(subject));
            foreach (Renderer renderer in allCharacterRenderers) renderer.enabled = subjectRenderers.Contains(renderer) && rendererStates[renderer];

            Vector3 previousPosition = captureCamera.transform.position;
            Quaternion previousRotation = captureCamera.transform.rotation;
            bool previousOrthographic = captureCamera.orthographic;
            float previousSize = captureCamera.orthographicSize;
            float previousSpeed = subject.animator != null ? subject.animator.speed : 1f;
            captureCamera.transform.position = subject.transform.position + clippingCameraOffset;
            Vector3 target = subject.transform.position + clippingTargetOffset;
            captureCamera.transform.rotation = Quaternion.LookRotation((target - captureCamera.transform.position).normalized, Vector3.up);
            captureCamera.orthographic = true;
            captureCamera.orthographicSize = clippingOrthographicSize;
            if (subject.animator != null) subject.animator.speed = 0f;

            int tile = Mathf.Clamp(clippingTileSize, 128, 720);
            var sheet = new Texture2D(tile * 3, tile, TextureFormat.RGB24, false, false);
            float[] phases = { 0.15f, 0.50f, 0.85f };
            for (int index = 0; index < phases.Length; index++)
            {
                subject.PlayState(state, phases[index]);
                if (subject.animator != null) subject.animator.Update(0f);
                ReadCameraIntoTexture(captureCamera, sheet, index * tile, 0, tile, tile);
            }
            sheet.Apply(false, false);
            File.WriteAllBytes(path, sheet.EncodeToPNG());
            Destroy(sheet);

            if (subject.animator != null) subject.animator.speed = previousSpeed;
            captureCamera.transform.position = previousPosition;
            captureCamera.transform.rotation = previousRotation;
            captureCamera.orthographic = previousOrthographic;
            captureCamera.orthographicSize = previousSize;
            foreach (KeyValuePair<Renderer, bool> pair in rendererStates) pair.Key.enabled = pair.Value;
        }

        private void EnsureReferences()
        {
            if (captureCamera == null) captureCamera = Camera.main ?? FindObjectsOfType<Camera>(true).FirstOrDefault(camera => camera.enabled);
            UnitPresentation[] found = FindObjectsOfType<UnitPresentation>(true);
            UnitPresentation[] active = found.Where(unit => unit.gameObject.activeInHierarchy).ToArray();
            bool lineupScene = sceneKind.IndexOf("LINEUP", StringComparison.OrdinalIgnoreCase) >= 0;
            bool battleScene = sceneKind.IndexOf("BATTLE", StringComparison.OrdinalIgnoreCase) >= 0;
            bool stressScene = sceneKind.IndexOf("STRESS", StringComparison.OrdinalIgnoreCase) >= 0;
            if ((lineupUnits == null || lineupUnits.Length == 0) && lineupScene) lineupUnits = active;
            if ((battleUnits == null || battleUnits.Length == 0) && battleScene) battleUnits = active;
            if ((validationUnits == null || validationUnits.Length == 0) && lineupScene) validationUnits = active;
            if ((stressUnits == null || stressUnits.Length == 0) && stressScene) stressUnits = active;
            if (lineupUnits == null) lineupUnits = Array.Empty<UnitPresentation>();
            if (battleUnits == null) battleUnits = Array.Empty<UnitPresentation>();
            if (validationUnits == null) validationUnits = Array.Empty<UnitPresentation>();
            if (stressUnits == null) stressUnits = Array.Empty<UnitPresentation>();
            if (stressPrefabs == null) stressPrefabs = Array.Empty<UnitPresentation>();
        }

        private V1EvidenceMode ResolveRequestedMode()
        {
            // Each evidence scene owns only its authored population. "All" therefore
            // means all checks appropriate to the routed scene, never running a 100-unit
            // stress sample against the 14-unit lineup by accident.
            if (HasArgument("-v1CharacterCaptureAll")) return InferModeFromSceneKind();
            V1EvidenceMode requested = V1EvidenceMode.None;
            if (HasArgument("-v1CharacterLineup")) requested |= V1EvidenceMode.Lineup;
            if (HasArgument("-v1CharacterBattle")) requested |= V1EvidenceMode.Battle;
            if (HasArgument("-v1CharacterValidate")) requested |= V1EvidenceMode.Validation;
            if (HasArgument("-v1CharacterStress")) requested |= V1EvidenceMode.Stress;
            return requested != V1EvidenceMode.None ? requested : captureMode;
        }

        private V1EvidenceMode InferModeFromSceneKind()
        {
            if (sceneKind.IndexOf("BATTLE", StringComparison.OrdinalIgnoreCase) >= 0) return V1EvidenceMode.Battle;
            if (sceneKind.IndexOf("STRESS", StringComparison.OrdinalIgnoreCase) >= 0) return V1EvidenceMode.Stress;
            if (sceneKind.IndexOf("LINEUP", StringComparison.OrdinalIgnoreCase) >= 0) return V1EvidenceMode.Lineup | V1EvidenceMode.Validation;
            return V1EvidenceMode.None;
        }

        private static UnitPresentation[] ResolveActiveUnits(UnitPresentation[] configured)
        {
            if (configured != null && configured.Any(unit => unit != null))
            {
                return configured.Where(unit => unit != null && unit.gameObject.activeInHierarchy).ToArray();
            }
            return FindObjectsOfType<UnitPresentation>(true).Where(unit => unit.gameObject.activeInHierarchy).ToArray();
        }

        private static void SetEvidenceControl(IEnumerable<UnitPresentation> units, bool controlled)
        {
            foreach (UnitPresentation unit in units.Where(unit => unit != null))
            {
                unit.SetAutomaticDistanceUpdates(!controlled);
                if (unit.animator != null) unit.animator.speed = controlled ? 0f : 1f;
            }
        }

        private static void ApplyPosePattern(UnitPresentation[] units, UnitAnimationState[] states, float normalizedTime)
        {
            if (states == null || states.Length == 0) return;
            for (int index = 0; index < units.Length; index++)
            {
                UnitPresentation unit = units[index];
                if (unit == null) continue;
                unit.SetAutomaticDistanceUpdates(false);
                if (unit.animator != null) unit.animator.speed = 0f;
                unit.PlayState(states[index % states.Length], Mathf.Repeat(normalizedTime + index * 0.071f, 0.94f));
                if (unit.animator != null) unit.animator.Update(0f);
            }
        }

        private static Renderer[] GetUnitRenderers(UnitPresentation unit)
        {
            if (unit == null) return Array.Empty<Renderer>();
            if (unit.characterRenderers != null && unit.characterRenderers.Length > 0)
            {
                return unit.characterRenderers.Where(renderer => renderer != null).ToArray();
            }
            return unit.GetComponentsInChildren<Renderer>(true);
        }

        private static AnimationClip GetCurrentClip(Animator animator)
        {
            if (animator == null) return null;
            AnimatorClipInfo[] clips = animator.GetCurrentAnimatorClipInfo(0);
            return clips != null && clips.Length > 0 ? clips[0].clip : null;
        }

        private static Bounds CalculateBounds(GameObject root)
        {
            Renderer[] renderers = root.GetComponentsInChildren<Renderer>(true)
                .Where(renderer => renderer.enabled && renderer.gameObject.activeInHierarchy)
                .ToArray();
            if (renderers.Length == 0) return new Bounds(root.transform.position, Vector3.zero);
            Bounds result = renderers[0].bounds;
            for (int index = 1; index < renderers.Length; index++) result.Encapsulate(renderers[index].bounds);
            return result;
        }

        private static bool HasFiniteTransforms(Transform root)
        {
            foreach (Transform transformToCheck in root.GetComponentsInChildren<Transform>(true))
            {
                if (!IsFinite(transformToCheck.localPosition) || !IsFinite(transformToCheck.localScale) || !IsFinite(transformToCheck.localRotation)) return false;
            }
            return true;
        }

        private static bool IsFinite(Vector3 value)
        {
            return IsFinite(value.x) && IsFinite(value.y) && IsFinite(value.z);
        }

        private static bool IsFinite(Quaternion value)
        {
            return IsFinite(value.x) && IsFinite(value.y) && IsFinite(value.z) && IsFinite(value.w);
        }

        private static bool IsFinite(float value)
        {
            return !float.IsNaN(value) && !float.IsInfinity(value);
        }

        private static Mesh GetRendererMesh(Renderer renderer)
        {
            if (renderer is SkinnedMeshRenderer skinned) return skinned.sharedMesh;
            MeshFilter filter = renderer.GetComponent<MeshFilter>();
            return filter != null ? filter.sharedMesh : null;
        }

        private static int GetTriangleCount(Mesh mesh)
        {
            if (mesh == null) return 0;
            int count = 0;
            for (int subMesh = 0; subMesh < mesh.subMeshCount; subMesh++) count += (int)mesh.GetIndexCount(subMesh) / 3;
            return count;
        }

        private static long CalculateAllLoadedTextureMemory()
        {
            long bytes = 0;
            var ids = new HashSet<int>();
            foreach (Texture texture in Resources.FindObjectsOfTypeAll<Texture>())
            {
                if (texture != null && ids.Add(texture.GetInstanceID())) bytes += Profiler.GetRuntimeMemorySizeLong(texture);
            }
            return bytes;
        }

        private static CounterMetric CreateLongMetric(List<long> values)
        {
            if (values == null || values.Count == 0)
            {
                return new CounterMetric { available = false, mean = -1f, last = -1, maximum = -1, validSamples = 0, display = "NOT_AVAILABLE" };
            }
            float mean = (float)values.Average(value => (double)value);
            return new CounterMetric
            {
                available = true,
                mean = mean,
                last = values[values.Count - 1],
                maximum = values.Max(),
                validSamples = values.Count,
                display = mean.ToString("F2")
            };
        }

        private static CounterMetric CreateNanosecondMetric(List<long> values)
        {
            CounterMetric result = CreateLongMetric(values);
            if (!result.available) return result;
            result.mean /= 1_000_000f;
            result.last = (long)Math.Round(result.last / 1_000_000d);
            result.maximum = (long)Math.Round(result.maximum / 1_000_000d);
            result.display = result.mean.ToString("F3") + " ms";
            return result;
        }

        private static float Percentile(List<float> values, float percentile)
        {
            if (values == null || values.Count == 0) return -1f;
            float[] sorted = values.OrderBy(value => value).ToArray();
            int index = Mathf.Clamp(Mathf.CeilToInt(percentile * sorted.Length) - 1, 0, sorted.Length - 1);
            return sorted[index];
        }

        private static void AddPositive(ProfilerRecorder recorder, List<long> values)
        {
            if (!recorder.Valid || recorder.Count <= 0) return;
            long value = recorder.LastValue;
            if (value > 0) values.Add(value);
        }

        private static ProfilerRecorder StartRecorder(ProfilerCategory category, string name, int capacity = 1)
        {
            try
            {
                return ProfilerRecorder.StartNew(category, name, capacity);
            }
            catch (Exception exception)
            {
                Debug.LogWarning("Profiler counter unavailable: " + name + ". " + exception.Message);
                return default;
            }
        }

        private static void DisposeRecorder(ref ProfilerRecorder recorder)
        {
            if (recorder.Valid) recorder.Dispose();
            recorder = default;
        }

        private static void CaptureCamera(Camera camera, string path, int width, int height)
        {
            var texture = new Texture2D(width, height, TextureFormat.RGB24, false, false);
            ReadCameraIntoTexture(camera, texture, 0, 0, width, height);
            texture.Apply(false, false);
            File.WriteAllBytes(path, texture.EncodeToPNG());
            Destroy(texture);
        }

        private static void ReadCameraIntoTexture(Camera camera, Texture2D destination, int destinationX, int destinationY, int width, int height)
        {
            var renderTexture = new RenderTexture(width, height, 24, RenderTextureFormat.ARGB32)
            {
                antiAliasing = 4,
                name = "V1CharacterCapture_" + width + "x" + height
            };
            renderTexture.Create();
            RenderTexture previousActive = RenderTexture.active;
            RenderTexture previousTarget = camera.targetTexture;
            try
            {
                camera.targetTexture = renderTexture;
                camera.Render();
                RenderTexture.active = renderTexture;
                destination.ReadPixels(new Rect(0, 0, width, height), destinationX, destinationY, false);
            }
            finally
            {
                camera.targetTexture = previousTarget;
                RenderTexture.active = previousActive;
                renderTexture.Release();
                Destroy(renderTexture);
            }
        }

        private static bool HasArgument(string expected)
        {
            return Environment.GetCommandLineArgs().Any(argument => string.Equals(argument, expected, StringComparison.OrdinalIgnoreCase));
        }

        private static int ReadIntArgument(string name, int fallback)
        {
            string[] arguments = Environment.GetCommandLineArgs();
            for (int index = 0; index < arguments.Length - 1; index++)
            {
                if (string.Equals(arguments[index], name, StringComparison.OrdinalIgnoreCase) && int.TryParse(arguments[index + 1], out int parsed)) return parsed;
            }
            return fallback;
        }

        private static string ReadStringArgument(string name, string fallback)
        {
            string[] arguments = Environment.GetCommandLineArgs();
            for (int index = 0; index < arguments.Length - 1; index++)
            {
                if (string.Equals(arguments[index], name, StringComparison.OrdinalIgnoreCase)) return arguments[index + 1];
            }
            return fallback;
        }

        private static string ResolveOutputDirectory(string configured)
        {
            // Generated desktop scenes intentionally carry an absolute evidence
            // path. Mini Game / WebGL cannot write to a Windows drive path, so
            // route those runs to the platform-owned persistent filesystem.
            bool desktopWindows = Application.platform == RuntimePlatform.WindowsEditor ||
                                  Application.platform == RuntimePlatform.WindowsPlayer;
            if (desktopWindows && !string.IsNullOrWhiteSpace(configured))
            {
                return Path.GetFullPath(configured);
            }

            if (!desktopWindows)
            {
                return Path.Combine(
                    Application.persistentDataPath,
                    "toonypeople-v1-character-production-evidence");
            }

            DirectoryInfo current = new DirectoryInfo(Path.GetFullPath(Application.dataPath));
            while (current != null)
            {
                string reports = Path.Combine(current.FullName, "docs", "reports");
                if (Directory.Exists(reports))
                {
                    return Path.Combine(reports, "evidence", "toonypeople-v1-character-production");
                }
                current = current.Parent;
            }
            return Path.Combine(Application.persistentDataPath, "toonypeople-v1-character-production-evidence");
        }

        private static string SafeFileName(string value)
        {
            foreach (char invalid in Path.GetInvalidFileNameChars()) value = value.Replace(invalid, '_');
            return value;
        }

        private static float ToMB(long bytes)
        {
            return bytes < 0 ? -1f : bytes / (1024f * 1024f);
        }

        private void OnDestroy()
        {
            foreach (UnitPresentation unit in runtimeStressInstances)
            {
                if (unit != null) Destroy(unit.gameObject);
            }
            runtimeStressInstances.Clear();
        }
    }
}
