using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using StrategyDefense.G45;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace StrategyDefense.Breakthrough
{
    /// <summary>
    /// Structure health/status presentation. Damage is already resolved in the
    /// TypeScript Simulation before this component receives a snapshot.
    /// </summary>
    public sealed class BreakthroughStructurePresenter : MonoBehaviour
    {
        public string structureId;
        public string sourceAssetPath;
        public Transform sourceVisual;
        public Transform legacySourceVisual;
        public Transform projectileMuzzle;
        public TextMesh worldLabel;
        public TextMesh destroyedStatusLabel;
        public Text screenStatusLabel;
        public RectTransform screenLabelCanvas;
        public Transform healthFill;
        public Renderer feedbackRenderer;
        public G45RuntimeEvidence runtimeEvidence;
        public Color towerColor = new Color(1f, 0.34f, 0.16f, 1f);
        public Color coreColor = new Color(0.82f, 0.18f, 0.2f, 1f);
        public Color destroyedColor = new Color(0.25f, 0.25f, 0.25f, 1f);

        private Vector3 healthFillScale = Vector3.one;
        private Material runtimeFeedbackMaterial;
        private float feedbackUntil;
        private bool authoritativeDestroyed;
        private Camera worldCamera;
        private SourceTint currentSourceTint = (SourceTint)(-1);
        private readonly List<SourceRendererState> sourceRendererStates =
            new List<SourceRendererState>();
        private readonly HashSet<string> diagnosticPhases =
            new HashSet<string>(StringComparer.Ordinal);
        private readonly HashSet<string> diagnosticScreenshots =
            new HashSet<string>(StringComparer.Ordinal);
        private readonly string diagnosticRunId = Guid.NewGuid().ToString("N");
        private int diagnosticEpoch;
        private float lastSnapshotHp = -1f;
        private float lastSnapshotMaxHp = -1f;
        private string lastSnapshotStatus = string.Empty;
        private string lastDiagnosticMatchId = string.Empty;
        private string lastDiagnosticGameplayPhase = string.Empty;

        private static readonly int BaseColorId = Shader.PropertyToID("_BaseColor");
        private static readonly int ColorId = Shader.PropertyToID("_Color");

        private sealed class SourceRendererState
        {
            public Renderer renderer;
            public Color[] baseColors;
            public MaterialPropertyBlock block;
        }

        [Serializable]
        private sealed class RuntimeMaterialDiagnostic
        {
            public string name;
            public string shader;
            public bool shaderSupported;
            public int renderQueue;
            public float colorAlpha;
            public string mainTexture;
        }

        [Serializable]
        private sealed class RuntimeRendererDiagnostic
        {
            public string hierarchyPath;
            public int instanceId;
            public string rendererType;
            public string mesh;
            public bool enabled;
            public bool activeSelf;
            public bool activeInHierarchy;
            public bool isVisible;
            public int layer;
            public string layerName;
            public Vector3 boundsCenter;
            public Vector3 boundsSize;
            public RuntimeMaterialDiagnostic[] materials;
        }

        [Serializable]
        private sealed class CoreRuntimeDiagnostic
        {
            public string task = "V1_NO328_CORE_VISIBLE_AND_STATION_LIVENESS_FIX";
            public string capturedAtUtc;
            public string runInstanceId;
            public int epoch;
            public string phase;
            public string matchId;
            public string gameplayPhase;
            public int frame;
            public float realtimeSeconds;
            public string scene;
            public string structureId;
            public int presenterInstanceId;
            public string sourceAssetPath;
            public string sourceHierarchyPath;
            public int sourceInstanceId;
            public bool sourceActiveSelf;
            public bool sourceActiveInHierarchy;
            public string parentActivationChain;
            public Vector3 sourceWorldPosition;
            public Vector3 sourceLocalPosition;
            public Vector3 sourceLossyScale;
            public Vector3 combinedBoundsCenter;
            public Vector3 combinedBoundsSize;
            public int rendererCount;
            public int enabledRendererCount;
            public int activeRendererCount;
            public int supportedShaderRendererCount;
            public int opaqueRendererCount;
            public RuntimeRendererDiagnostic[] renderers;
            public string legacySourceHierarchyPath;
            public int legacyRendererCount;
            public int legacyEnabledRendererCount;
            public string camera;
            public int cameraCullingMask;
            public bool sourceLayerIncludedByCamera;
            public bool combinedBoundsInsideCameraFrustum;
            public Vector3 boundsCenterScreenPoint;
            public float snapshotHp;
            public float snapshotMaxHp;
            public string snapshotStatus;
            public bool authoritativeDestroyed;
            public bool runtimePixelPrerequisitesPass;
        }

        public Vector3 ProjectileOrigin => projectileMuzzle != null
            ? projectileMuzzle.position
            : transform.position + Vector3.up * 3.2f;
        public bool MatchResetStateIsClean => !float.IsInfinity(feedbackUntil)
            && !authoritativeDestroyed
            && (healthFill == null
                || ((healthFill.localScale - healthFillScale).sqrMagnitude < 0.000001f
                    && healthFill.parent != null
                    && healthFill.parent.gameObject.activeSelf))
            && (destroyedStatusLabel == null || !destroyedStatusLabel.gameObject.activeSelf)
            && (projectileMuzzle == null || projectileMuzzle.gameObject.activeSelf);

        private void Awake()
        {
            EnsureCoreVisualRuntimeReady();
            if (healthFill != null) healthFillScale = healthFill.localScale;
            CaptureSourceRenderers();
            if (feedbackRenderer != null && feedbackRenderer.sharedMaterial != null)
            {
                runtimeFeedbackMaterial = new Material(feedbackRenderer.sharedMaterial);
                feedbackRenderer.sharedMaterial = runtimeFeedbackMaterial;
            }
            worldCamera = Camera.main;
            ApplyPersistentState();
        }

        private IEnumerator Start()
        {
            // Wait until every scene Awake has completed, including the evidence
            // recorder and the main camera. This is the real standalone runtime
            // state before a gameplay snapshot has been consumed.
            yield return new WaitForEndOfFrame();
            RecordRuntimeDiagnostic("LOADED", string.Empty, string.Empty);
        }

        private void Update()
        {
            if (Time.unscaledTime <= feedbackUntil) return;
            ApplyPersistentState();
        }

        private void LateUpdate()
        {
            if (worldCamera == null) worldCamera = Camera.main;
            if (worldCamera == null) return;
            FaceCamera(worldLabel != null ? worldLabel.transform : null);
            FaceCamera(destroyedStatusLabel != null ? destroyedStatusLabel.transform : null);
            FaceCamera(healthFill != null ? healthFill.parent : null);
            UpdateScreenStatusPosition();
        }

        private void FaceCamera(Transform target)
        {
            if (target == null || !target.gameObject.activeInHierarchy) return;
            Vector3 direction = target.position - worldCamera.transform.position;
            if (direction.sqrMagnitude <= 0.000001f) return;
            target.rotation = Quaternion.LookRotation(direction, Vector3.up);
        }

        public void Apply(BreakthroughStructureSnapshotDto state)
        {
            if (state == null) return;
            lastSnapshotHp = state.hp;
            lastSnapshotMaxHp = state.maxHp;
            lastSnapshotStatus = state.status ?? string.Empty;
            float ratio = state.maxHp > 0f ? Mathf.Clamp01(state.hp / state.maxHp) : 0f;
            if (healthFill != null)
            {
                Vector3 scale = healthFillScale;
                scale.x *= ratio;
                healthFill.localScale = scale;
            }
            bool destroyed = state.hp <= 0f
                || string.Equals(state.status, "DESTROYED", StringComparison.OrdinalIgnoreCase)
                || string.Equals(state.status, "DISABLED", StringComparison.OrdinalIgnoreCase);
            authoritativeDestroyed = destroyed;
            if (worldLabel != null)
            {
                string name = string.Equals(structureId, "TOWER_01", StringComparison.Ordinal)
                    ? "防御塔"
                    : "敌方指挥所";
                worldLabel.text = name + "  " + Mathf.CeilToInt(Mathf.Max(0f, state.hp))
                    + "/" + Mathf.CeilToInt(Mathf.Max(0f, state.maxHp))
                    + (destroyed ? "  已摧毁" : string.Empty);
                if (screenStatusLabel != null)
                {
                    screenStatusLabel.text = worldLabel.text;
                    screenStatusLabel.color = destroyed
                        ? new Color(1f, 0.68f, 0.3f, 1f)
                        : Color.white;
                }
            }
            if (destroyed || Time.unscaledTime > feedbackUntil) ApplyPersistentState();
            if (destroyed) RecordRuntimeDiagnostic("DESTROYED_SNAPSHOT", string.Empty, string.Empty);
        }

        public void TriggerHit()
        {
            if (authoritativeDestroyed) return;
            feedbackUntil = Time.unscaledTime + 0.18f;
            ApplyFeedbackColor(Color.white);
            ApplySourceTint(SourceTint.Hit);
            RecordRuntimeDiagnostic("FIRST_HIT", string.Empty, string.Empty);
        }

        public void TriggerDestroyed()
        {
            authoritativeDestroyed = true;
            feedbackUntil = 0f;
            ApplyPersistentState();
            RecordRuntimeDiagnostic("DESTROYED_EVENT", string.Empty, string.Empty);
        }

        /// <summary>
        /// Clears presentation-only hit/destruction state when the authoritative
        /// match identity changes. The following snapshot remains the sole source
        /// of HP/status and immediately reapplies the new match state.
        /// </summary>
        public void ResetForMatch()
        {
            diagnosticEpoch += 1;
            diagnosticPhases.Clear();
            feedbackUntil = 0f;
            authoritativeDestroyed = false;
            lastSnapshotHp = -1f;
            lastSnapshotMaxHp = -1f;
            lastSnapshotStatus = string.Empty;
            EnsureCoreVisualRuntimeReady();
            if (healthFill != null) healthFill.localScale = healthFillScale;
            ApplyPersistentState();
        }

        /// <summary>
        /// Writes a phase-specific record for the one live CORE_01 presenter.
        /// The record describes the exact built-player hierarchy, renderers,
        /// shaders, bounds and camera inclusion; it does not change gameplay.
        /// </summary>
        public void RecordRuntimeDiagnostic(string phase, string matchId, string gameplayPhase)
        {
            if (!string.Equals(structureId, "CORE_01", StringComparison.Ordinal)
                || string.IsNullOrEmpty(phase)) return;
            string phaseKey = diagnosticEpoch + ":" + phase;
            if (!diagnosticPhases.Add(phaseKey)) return;
            if (!string.IsNullOrEmpty(matchId)) lastDiagnosticMatchId = matchId;
            if (!string.IsNullOrEmpty(gameplayPhase)) lastDiagnosticGameplayPhase = gameplayPhase;

            EnsureCoreVisualRuntimeReady();
            Camera camera = Camera.main;
            Renderer[] sourceRenderers = sourceVisual != null
                ? sourceVisual.GetComponentsInChildren<Renderer>(true)
                : Array.Empty<Renderer>();
            RuntimeRendererDiagnostic[] rendererRecords = sourceRenderers
                .Select(renderer => BuildRendererDiagnostic(renderer))
                .ToArray();
            Bounds combined = CombineBounds(sourceRenderers);
            bool hasBounds = sourceRenderers.Length > 0;
            bool insideFrustum = camera != null && hasBounds
                && GeometryUtility.TestPlanesAABB(GeometryUtility.CalculateFrustumPlanes(camera), combined);
            int layer = sourceVisual != null ? sourceVisual.gameObject.layer : gameObject.layer;
            bool layerIncluded = camera != null && (camera.cullingMask & (1 << layer)) != 0;
            Renderer[] legacyRenderers = legacySourceVisual != null
                ? legacySourceVisual.GetComponentsInChildren<Renderer>(true)
                : Array.Empty<Renderer>();
            bool pixelPrerequisites = sourceVisual != null
                && sourceVisual.gameObject.activeInHierarchy
                && sourceRenderers.Length > 0
                && sourceRenderers.All(renderer => renderer.enabled && renderer.gameObject.activeInHierarchy)
                && rendererRecords.All(renderer => renderer.materials.Length > 0
                    && renderer.materials.All(material => material.shaderSupported && material.colorAlpha > 0.001f))
                && layerIncluded
                && insideFrustum;

            var record = new CoreRuntimeDiagnostic
            {
                capturedAtUtc = DateTime.UtcNow.ToString("O"),
                runInstanceId = diagnosticRunId,
                epoch = diagnosticEpoch,
                phase = phase,
                matchId = !string.IsNullOrEmpty(matchId) ? matchId : lastDiagnosticMatchId,
                gameplayPhase = !string.IsNullOrEmpty(gameplayPhase)
                    ? gameplayPhase
                    : lastDiagnosticGameplayPhase,
                frame = Time.frameCount,
                realtimeSeconds = Time.realtimeSinceStartup,
                scene = SceneManager.GetActiveScene().path,
                structureId = structureId,
                presenterInstanceId = GetInstanceID(),
                sourceAssetPath = sourceAssetPath,
                sourceHierarchyPath = HierarchyPath(sourceVisual),
                sourceInstanceId = sourceVisual != null ? sourceVisual.gameObject.GetInstanceID() : 0,
                sourceActiveSelf = sourceVisual != null && sourceVisual.gameObject.activeSelf,
                sourceActiveInHierarchy = sourceVisual != null && sourceVisual.gameObject.activeInHierarchy,
                parentActivationChain = ParentActivationChain(sourceVisual),
                sourceWorldPosition = sourceVisual != null ? sourceVisual.position : Vector3.zero,
                sourceLocalPosition = sourceVisual != null ? sourceVisual.localPosition : Vector3.zero,
                sourceLossyScale = sourceVisual != null ? sourceVisual.lossyScale : Vector3.zero,
                combinedBoundsCenter = hasBounds ? combined.center : Vector3.zero,
                combinedBoundsSize = hasBounds ? combined.size : Vector3.zero,
                rendererCount = sourceRenderers.Length,
                enabledRendererCount = sourceRenderers.Count(renderer => renderer.enabled),
                activeRendererCount = sourceRenderers.Count(renderer => renderer.gameObject.activeInHierarchy),
                supportedShaderRendererCount = rendererRecords.Count(renderer =>
                    renderer.materials.Length > 0 && renderer.materials.All(material => material.shaderSupported)),
                opaqueRendererCount = rendererRecords.Count(renderer =>
                    renderer.materials.Length > 0 && renderer.materials.All(material => material.colorAlpha > 0.001f)),
                renderers = rendererRecords,
                legacySourceHierarchyPath = HierarchyPath(legacySourceVisual),
                legacyRendererCount = legacyRenderers.Length,
                legacyEnabledRendererCount = legacyRenderers.Count(renderer => renderer.enabled),
                camera = camera != null ? camera.name : string.Empty,
                cameraCullingMask = camera != null ? camera.cullingMask : 0,
                sourceLayerIncludedByCamera = layerIncluded,
                combinedBoundsInsideCameraFrustum = insideFrustum,
                boundsCenterScreenPoint = camera != null && hasBounds
                    ? camera.WorldToScreenPoint(combined.center)
                    : Vector3.zero,
                snapshotHp = lastSnapshotHp,
                snapshotMaxHp = lastSnapshotMaxHp,
                snapshotStatus = lastSnapshotStatus,
                authoritativeDestroyed = authoritativeDestroyed,
                runtimePixelPrerequisitesPass = pixelPrerequisites
            };

            try
            {
                string directory = runtimeEvidence != null
                    ? runtimeEvidence.EvidenceDirectory
                    : string.Empty;
                if (string.IsNullOrEmpty(directory))
                    directory = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "Evidence"));
                Directory.CreateDirectory(directory);
                string path = Path.Combine(directory, "NO328_CORE_RUNTIME_DIAGNOSTICS.jsonl");
                File.AppendAllText(path, JsonUtility.ToJson(record, false) + Environment.NewLine,
                    new UTF8Encoding(false));
                Debug.Log("[BREAKTHROUGH_CORE_RUNTIME_DIAGNOSTIC] phase=" + phase
                    + " instance=" + record.presenterInstanceId
                    + " renderers=" + record.rendererCount
                    + " enabled=" + record.enabledRendererCount
                    + " active=" + record.activeRendererCount
                    + " shaderSupported=" + record.supportedShaderRendererCount
                    + " inFrustum=" + record.combinedBoundsInsideCameraFrustum
                    + " pixelPrerequisites=" + record.runtimePixelPrerequisitesPass
                    + " path=" + path);
            }
            catch (Exception exception)
            {
                Debug.LogError("[BREAKTHROUGH_CORE_RUNTIME_DIAGNOSTIC_WRITE_FAILED] " + exception);
            }

            CaptureDiagnosticScreenshot(phase);
        }

        private void CaptureDiagnosticScreenshot(string phase)
        {
            if (runtimeEvidence == null) return;
            string group;
            string fileName;
            switch (phase)
            {
                case "LOADED":
                    group = "LOADED";
                    fileName = "CORE_RUNTIME_00_LOADED.png";
                    break;
                case "FIRST_SNAPSHOT":
                    group = "FIRST_SNAPSHOT";
                    fileName = "CORE_RUNTIME_01_FIRST_SNAPSHOT.png";
                    break;
                case "PREPARATION":
                    group = "PREPARATION";
                    fileName = "CORE_RUNTIME_02_PREPARATION.png";
                    break;
                case "FIRST_HIT":
                    group = "FIRST_HIT";
                    fileName = "CORE_RUNTIME_03_FIRST_HIT.png";
                    break;
                case "DESTROYED_EVENT":
                case "DESTROYED_SNAPSHOT":
                    group = "DESTROYED";
                    fileName = "CORE_RUNTIME_04_DESTROYED.png";
                    break;
                default:
                    return;
            }
            if (!diagnosticScreenshots.Add(group)) return;
            StartCoroutine(runtimeEvidence.CaptureNamedRuntimeScreenshot(fileName));
        }

        private void EnsureCoreVisualRuntimeReady()
        {
            if (!string.Equals(structureId, "CORE_01", StringComparison.Ordinal)
                || sourceVisual == null) return;
            sourceVisual.gameObject.SetActive(true);
            foreach (Renderer renderer in sourceVisual.GetComponentsInChildren<Renderer>(true))
            {
                if (renderer == null) continue;
                renderer.gameObject.SetActive(true);
                renderer.enabled = true;
            }
        }

        private static RuntimeRendererDiagnostic BuildRendererDiagnostic(Renderer renderer)
        {
            Material[] materials = renderer != null
                ? renderer.sharedMaterials
                : Array.Empty<Material>();
            return new RuntimeRendererDiagnostic
            {
                hierarchyPath = renderer != null ? HierarchyPath(renderer.transform) : string.Empty,
                instanceId = renderer != null ? renderer.GetInstanceID() : 0,
                rendererType = renderer != null ? renderer.GetType().Name : string.Empty,
                mesh = RendererMeshName(renderer),
                enabled = renderer != null && renderer.enabled,
                activeSelf = renderer != null && renderer.gameObject.activeSelf,
                activeInHierarchy = renderer != null && renderer.gameObject.activeInHierarchy,
                isVisible = renderer != null && renderer.isVisible,
                layer = renderer != null ? renderer.gameObject.layer : -1,
                layerName = renderer != null ? LayerMask.LayerToName(renderer.gameObject.layer) : string.Empty,
                boundsCenter = renderer != null ? renderer.bounds.center : Vector3.zero,
                boundsSize = renderer != null ? renderer.bounds.size : Vector3.zero,
                materials = materials.Select(material =>
                {
                    float alpha = 1f;
                    if (material != null && material.HasProperty(BaseColorId))
                        alpha = material.GetColor(BaseColorId).a;
                    else if (material != null && material.HasProperty(ColorId))
                        alpha = material.GetColor(ColorId).a;
                    return new RuntimeMaterialDiagnostic
                    {
                        name = material != null ? material.name : string.Empty,
                        shader = material != null && material.shader != null ? material.shader.name : string.Empty,
                        shaderSupported = material != null && material.shader != null && material.shader.isSupported,
                        renderQueue = material != null ? material.renderQueue : -1,
                        colorAlpha = alpha,
                        mainTexture = material != null && material.mainTexture != null
                            ? material.mainTexture.name
                            : string.Empty
                    };
                }).ToArray()
            };
        }

        private static string RendererMeshName(Renderer renderer)
        {
            if (renderer is SkinnedMeshRenderer skinned && skinned.sharedMesh != null)
                return skinned.sharedMesh.name;
            MeshFilter filter = renderer != null ? renderer.GetComponent<MeshFilter>() : null;
            return filter != null && filter.sharedMesh != null ? filter.sharedMesh.name : string.Empty;
        }

        private static Bounds CombineBounds(Renderer[] renderers)
        {
            if (renderers == null || renderers.Length == 0) return new Bounds();
            Bounds result = renderers[0].bounds;
            for (int index = 1; index < renderers.Length; index++)
                result.Encapsulate(renderers[index].bounds);
            return result;
        }

        private static string HierarchyPath(Transform value)
        {
            if (value == null) return string.Empty;
            var names = new List<string>();
            for (Transform cursor = value; cursor != null; cursor = cursor.parent)
                names.Add(cursor.name);
            names.Reverse();
            return string.Join("/", names);
        }

        private static string ParentActivationChain(Transform value)
        {
            if (value == null) return string.Empty;
            var states = new List<string>();
            for (Transform cursor = value; cursor != null; cursor = cursor.parent)
                states.Add(cursor.name + "[self=" + cursor.gameObject.activeSelf
                    + ",hierarchy=" + cursor.gameObject.activeInHierarchy + "]");
            return string.Join(" <- ", states);
        }

        private void CaptureSourceRenderers()
        {
            sourceRendererStates.Clear();
            currentSourceTint = (SourceTint)(-1);
            if (sourceVisual == null) return;
            foreach (Renderer renderer in sourceVisual.GetComponentsInChildren<Renderer>(true))
            {
                if (renderer == null) continue;
                Material[] materials = renderer.sharedMaterials;
                var colors = new Color[materials.Length];
                for (int index = 0; index < materials.Length; index++)
                {
                    Material material = materials[index];
                    if (material != null && material.HasProperty(BaseColorId))
                        colors[index] = material.GetColor(BaseColorId);
                    else if (material != null && material.HasProperty(ColorId))
                        colors[index] = material.GetColor(ColorId);
                    else colors[index] = Color.white;
                }
                sourceRendererStates.Add(new SourceRendererState
                {
                    renderer = renderer,
                    baseColors = colors,
                    block = new MaterialPropertyBlock()
                });
            }
        }

        private void UpdateScreenStatusPosition()
        {
            if (screenStatusLabel == null || screenLabelCanvas == null || worldCamera == null) return;
            Transform anchor = worldLabel != null ? worldLabel.transform : transform;
            Vector3 screen = worldCamera.WorldToScreenPoint(anchor.position + Vector3.up * 0.3f);
            bool visible = screen.z > 0f;
            screenStatusLabel.enabled = visible;
            if (!visible) return;
            Rect canvasRect = screenLabelCanvas.rect;
            float x = screen.x / Mathf.Max(1f, Screen.width) * canvasRect.width;
            float y = screen.y / Mathf.Max(1f, Screen.height) * canvasRect.height + 8f;
            screenStatusLabel.rectTransform.anchoredPosition = new Vector2(
                Mathf.Clamp(x - screenStatusLabel.rectTransform.sizeDelta.x * 0.5f,
                    8f, canvasRect.width - screenStatusLabel.rectTransform.sizeDelta.x - 8f),
                Mathf.Clamp(y, 154f, canvasRect.height - 116f));
        }

        private void ApplyPersistentState()
        {
            if (authoritativeDestroyed)
            {
                ApplyFeedbackColor(destroyedColor);
                ApplySourceTint(SourceTint.Destroyed);
            }
            else
            {
                ApplyFeedbackColor(BaseColor());
                ApplySourceTint(SourceTint.Original);
            }

            if (healthFill != null && healthFill.parent != null)
                healthFill.parent.gameObject.SetActive(!authoritativeDestroyed);
            if (destroyedStatusLabel != null)
                destroyedStatusLabel.gameObject.SetActive(authoritativeDestroyed);
            if (projectileMuzzle != null)
                projectileMuzzle.gameObject.SetActive(!authoritativeDestroyed);
        }

        private enum SourceTint
        {
            Original,
            Hit,
            Destroyed
        }

        private void ApplySourceTint(SourceTint tint)
        {
            if (currentSourceTint == tint) return;
            foreach (SourceRendererState state in sourceRendererStates)
            {
                if (state.renderer == null) continue;
                int count = state.baseColors != null ? state.baseColors.Length : 0;
                if (count == 0)
                {
                    state.renderer.SetPropertyBlock(null);
                    continue;
                }
                for (int materialIndex = 0; materialIndex < count; materialIndex++)
                {
                    state.block.Clear();
                    if (tint == SourceTint.Original)
                    {
                        state.renderer.SetPropertyBlock(state.block, materialIndex);
                        continue;
                    }

                    Color original = state.baseColors[materialIndex];
                    Color value;
                    if (tint == SourceTint.Hit)
                    {
                        value = Color.Lerp(original, Color.white, 0.78f);
                    }
                    else
                    {
                        float luminance = Mathf.Clamp01(original.grayscale);
                        float valueChannel = Mathf.Lerp(0.20f, 0.38f, luminance);
                        value = new Color(valueChannel * 0.90f, valueChannel * 0.94f,
                            valueChannel, original.a);
                    }
                    state.block.SetColor(BaseColorId, value);
                    state.block.SetColor(ColorId, value);
                    state.renderer.SetPropertyBlock(state.block, materialIndex);
                }
            }
            currentSourceTint = tint;
        }

        private Color BaseColor()
        {
            return string.Equals(structureId, "TOWER_01", StringComparison.Ordinal)
                ? towerColor
                : coreColor;
        }

        private void ApplyFeedbackColor(Color value)
        {
            if (runtimeFeedbackMaterial == null) return;
            if (runtimeFeedbackMaterial.HasProperty("_BaseColor"))
                runtimeFeedbackMaterial.SetColor("_BaseColor", value);
            if (runtimeFeedbackMaterial.HasProperty("_Color"))
                runtimeFeedbackMaterial.SetColor("_Color", value);
        }
    }
}
