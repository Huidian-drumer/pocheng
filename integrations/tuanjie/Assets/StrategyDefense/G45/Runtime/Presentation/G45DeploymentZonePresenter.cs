using System;
using UnityEngine;

namespace StrategyDefense.G45
{
    public sealed class G45DeploymentZonePresenter : MonoBehaviour
    {
        public string rallyId;
        public Renderer ringRenderer;
        public TextMesh worldLabel;
        public Collider hitCollider;
        public Font chineseFontAsset;
        public Color idleColor = new Color(0.12f, 0.62f, 1f, 0.22f);
        public Color activeColor = new Color(0.22f, 0.83f, 1f, 0.82f);

        private Vector3 baseScale;
        private Camera facingCamera;

        private void Awake()
        {
            if (ringRenderer != null) baseScale = ringRenderer.transform.localScale;
            facingCamera = Camera.main;
            G45ObjectivePresenter.ConfigureChineseFont(worldLabel, chineseFontAsset);
        }

        public void Apply(bool isActive, bool selected)
        {
            gameObject.SetActive(isActive);
            if (!isActive) return;
            if (ringRenderer != null)
            {
                Color color = selected ? activeColor : idleColor;
                var block = new MaterialPropertyBlock();
                ringRenderer.GetPropertyBlock(block);
                block.SetColor("_BaseColor", color);
                block.SetColor("_Color", color);
                ringRenderer.SetPropertyBlock(block);
                float pulse = selected ? 1f + Mathf.Sin(Time.unscaledTime * 6f) * 0.06f : 1f;
                ringRenderer.transform.localScale = baseScale * pulse;
            }
            if (worldLabel != null)
            {
                worldLabel.text = ChineseRally(rallyId) + (selected ? "\n点击地面出兵" : string.Empty);
                worldLabel.gameObject.SetActive(selected);
            }
        }

        /// <summary>
        /// Applies the authoritative deployment-zone centre and radius supplied
        /// by a map-aware gameplay snapshot. Legacy scenes never call this path.
        /// </summary>
        public void ApplyLayout(Vector3 worldCenter, float worldRadius)
        {
            if (worldRadius <= 0f || float.IsNaN(worldRadius) || float.IsInfinity(worldRadius)) return;
            transform.position = worldCenter;
            if (ringRenderer != null)
            {
                Vector3 scale = RingScaleForWorldRadius(ringRenderer, worldRadius);
                ringRenderer.transform.localScale = scale;
                baseScale = scale;
            }
            ResizeHitCollider(hitCollider, worldRadius);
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

        private void LateUpdate()
        {
            if (worldLabel == null || !worldLabel.gameObject.activeInHierarchy) return;
            if (facingCamera == null) facingCamera = Camera.main;
            if (facingCamera == null) return;
            worldLabel.transform.rotation = Quaternion.LookRotation(
                worldLabel.transform.position - facingCamera.transform.position,
                Vector3.up);
        }

        public static string ChineseRally(string id)
        {
            switch (id)
            {
                case "NORTH_RALLY": return "北侧出兵区";
                case "EAST_RALLY": return "东侧出兵区";
                case "SOUTH_RALLY": return "南侧出兵区";
                case "WEST_RALLY": return "西侧出兵区";
                default: return id ?? string.Empty;
            }
        }
    }
}
