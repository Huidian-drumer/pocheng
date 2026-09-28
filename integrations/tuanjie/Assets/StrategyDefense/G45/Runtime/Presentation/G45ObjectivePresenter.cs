using System;
using System.Linq;
using UnityEngine;

namespace StrategyDefense.G45
{
    public sealed class G45ObjectivePresenter : MonoBehaviour
    {
        public string objectiveId;
        public Renderer ringRenderer;
        public Renderer[] bannerRenderers = Array.Empty<Renderer>();
        public TextMesh worldLabel;
        public Collider hitCollider;
        public Font chineseFontAsset;
        public Material blueBannerMaterial;
        public Material redBannerMaterial;
        public Color blueColor = new Color(0.16f, 0.67f, 1f, 0.72f);
        public Color redColor = new Color(1f, 0.26f, 0.22f, 0.72f);
        public Color contestedColor = new Color(1f, 0.76f, 0.16f, 0.85f);

        private Vector3 baseRingScale;
        private Camera facingCamera;
        private Color currentRingColor;
        private float currentProgressScale = 1f;
        private bool currentContested;
        private float feedbackUntil;
        private Color feedbackColor;

        private void Awake()
        {
            if (ringRenderer != null) baseRingScale = ringRenderer.transform.localScale;
            facingCamera = Camera.main;
            ConfigureChineseFont(worldLabel, chineseFontAsset);
        }

        public void Apply(G45ObjectiveDto state)
        {
            if (state == null) return;
            objectiveId = state.objectiveId;
            Color color = state.contested
                ? contestedColor
                : string.Equals(state.owner, "BLUE", StringComparison.OrdinalIgnoreCase) ? blueColor : redColor;
            currentRingColor = color;
            currentContested = state.contested;
            currentProgressScale = Mathf.Lerp(0.88f, 1f, Mathf.Clamp01(state.captureProgress));
            UpdateRingVisual();

            Material banner = string.Equals(state.owner, "BLUE", StringComparison.OrdinalIgnoreCase)
                ? blueBannerMaterial
                : redBannerMaterial;
            if (banner != null)
            {
                foreach (Renderer renderer in bannerRenderers.Where(item => item != null))
                {
                    int count = Mathf.Max(1, renderer.sharedMaterials.Length);
                    var materials = new Material[count];
                    for (int index = 0; index < count; index++) materials[index] = banner;
                    renderer.sharedMaterials = materials;
                }
            }

            if (worldLabel != null)
            {
                worldLabel.text = ChineseName(state.objectiveId) + "\n" + ChineseState(state);
                worldLabel.color = Color.white;
            }
        }

        /// <summary>
        /// Applies map-authored position and capture radius without changing
        /// gameplay state. Called only by map-aware presentation mode; legacy
        /// scenes keep their serialized placement and scale.
        /// </summary>
        public void ApplyLayout(Vector3 worldCenter, float worldRadius)
        {
            if (worldRadius <= 0f || float.IsNaN(worldRadius) || float.IsInfinity(worldRadius)) return;
            transform.position = worldCenter;
            if (ringRenderer != null)
            {
                Vector3 scale = RingScaleForWorldRadius(ringRenderer, worldRadius);
                ringRenderer.transform.localScale = scale;
                baseRingScale = scale;
                UpdateRingVisual();
            }
            ResizeHitCollider(hitCollider, worldRadius);
        }

        private void LateUpdate()
        {
            UpdateRingVisual();
            if (worldLabel == null) return;
            if (facingCamera == null) facingCamera = Camera.main;
            if (facingCamera == null) return;
            worldLabel.transform.rotation = Quaternion.LookRotation(
                worldLabel.transform.position - facingCamera.transform.position,
                Vector3.up);
        }

        public void TriggerFeedback(Color color, float duration = 1.15f)
        {
            feedbackColor = color;
            feedbackUntil = Mathf.Max(feedbackUntil, Time.unscaledTime + Mathf.Max(0.1f, duration));
        }

        private void UpdateRingVisual()
        {
            if (ringRenderer == null) return;
            bool feedback = Time.unscaledTime < feedbackUntil;
            Color color = feedback ? feedbackColor : currentRingColor;
            var block = new MaterialPropertyBlock();
            ringRenderer.GetPropertyBlock(block);
            block.SetColor("_BaseColor", color);
            block.SetColor("_Color", color);
            ringRenderer.SetPropertyBlock(block);
            bool pulseActive = currentContested || feedback;
            float pulse = pulseActive ? 1f + Mathf.Sin(Time.unscaledTime * 9f) * 0.075f : 1f;
            ringRenderer.transform.localScale = baseRingScale * pulse * currentProgressScale;
        }

        private static Vector3 RingScaleForWorldRadius(Renderer renderer, float worldRadius)
        {
            Transform ring = renderer.transform;
            Vector3 scale = ring.localScale;
            Vector3 parentLossy = ring.parent != null ? ring.parent.lossyScale : Vector3.one;
            float meshRadiusX = 1f;
            float meshRadiusZ = 1f;
            MeshFilter filter = renderer.GetComponent<MeshFilter>();
            if (filter != null && filter.sharedMesh != null)
            {
                Vector3 extents = filter.sharedMesh.bounds.extents;
                if (extents.x > 0.0001f) meshRadiusX = extents.x;
                if (extents.z > 0.0001f) meshRadiusZ = extents.z;
            }
            scale.x = worldRadius / (meshRadiusX * Mathf.Max(0.0001f, Mathf.Abs(parentLossy.x)));
            scale.z = worldRadius / (meshRadiusZ * Mathf.Max(0.0001f, Mathf.Abs(parentLossy.z)));
            return scale;
        }

        private static void ResizeHitCollider(Collider value, float worldRadius)
        {
            if (value == null) return;
            Vector3 lossy = value.transform.lossyScale;
            float localDiameterX = worldRadius * 2f / Mathf.Max(0.0001f, Mathf.Abs(lossy.x));
            float localDiameterZ = worldRadius * 2f / Mathf.Max(0.0001f, Mathf.Abs(lossy.z));
            if (value is BoxCollider box)
            {
                Vector3 size = box.size;
                size.x = localDiameterX;
                size.z = localDiameterZ;
                box.size = size;
            }
            else if (value is SphereCollider sphere)
            {
                float horizontalScale = Mathf.Max(
                    Mathf.Max(0.0001f, Mathf.Abs(lossy.x)),
                    Mathf.Max(0.0001f, Mathf.Abs(lossy.z)));
                sphere.radius = worldRadius / horizontalScale;
            }
            else if (value is CapsuleCollider capsule)
            {
                float horizontalScale = Mathf.Max(
                    Mathf.Max(0.0001f, Mathf.Abs(lossy.x)),
                    Mathf.Max(0.0001f, Mathf.Abs(lossy.z)));
                capsule.radius = worldRadius / horizontalScale;
            }
        }

        public static string ChineseName(string id)
        {
            switch (id)
            {
                case "COMMAND": return "指挥所";
                case "BARRACKS": return "兵营";
                case "WORKSHOP": return "工坊";
                case "GRANARY": return "粮仓";
                default: return id ?? string.Empty;
            }
        }

        private static string ChineseState(G45ObjectiveDto state)
        {
            if (state.contested) return "争夺中";
            if (string.Equals(state.status, "CAPTURING", StringComparison.OrdinalIgnoreCase)) return "正在占领";
            return string.Equals(state.owner, "BLUE", StringComparison.OrdinalIgnoreCase) ? "我方控制" : "敌方控制";
        }

        internal static void ConfigureChineseFont(TextMesh text, Font bundledFont = null)
        {
            if (text == null) return;
            if (bundledFont != null)
            {
                text.font = bundledFont;
                MeshRenderer bundledRenderer = text.GetComponent<MeshRenderer>();
                if (bundledRenderer != null) bundledRenderer.sharedMaterial = bundledFont.material;
                return;
            }
            try
            {
                Font font = Font.CreateDynamicFontFromOSFont(
                    new[] { "Microsoft YaHei UI", "Microsoft YaHei", "SimHei", "Arial" }, 32);
                if (font != null)
                {
                    text.font = font;
                    MeshRenderer renderer = text.GetComponent<MeshRenderer>();
                    if (renderer != null) renderer.sharedMaterial = font.material;
                }
            }
            catch
            {
                // MiniGame platforms can reject OS font lookup; the serialized fallback remains.
            }
        }
    }
}
