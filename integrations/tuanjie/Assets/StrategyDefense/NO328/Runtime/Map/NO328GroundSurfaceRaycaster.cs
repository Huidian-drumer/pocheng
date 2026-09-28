using System;
using UnityEngine;
using UnityEngine.EventSystems;

namespace StrategyDefense.NO328
{
    /// <summary>
    /// Presentation/input boundary for NO328 ground. Only MeshCollider and
    /// TerrainCollider hits on the dedicated Ground layer are accepted; buildings,
    /// units, props and objective trigger volumes can never become placement ground.
    /// </summary>
    public sealed class NO328GroundSurfaceRaycaster : MonoBehaviour
    {
        [Header("Dedicated ground collision")]
        public string requiredGroundLayerName = "Ground";
        public LayerMask groundLayerMask;
        public bool requireExclusiveGroundLayer = true;
        public QueryTriggerInteraction triggerInteraction = QueryTriggerInteraction.Ignore;

        [Header("Ray limits")]
        [Min(1f)] public float screenRayDistance = 500f;
        [Min(1f)] public float verticalSampleHalfHeight = 250f;

        public int GroundLayerMaskValue => groundLayerMask.value;
        public int RequiredGroundLayer => LayerMask.NameToLayer(requiredGroundLayerName);
        public bool IsConfigured => string.IsNullOrEmpty(ConfigurationError);
        public string ConfigurationError
        {
            get
            {
                int layer = RequiredGroundLayer;
                if (layer < 0) return "Required layer does not exist: " + requiredGroundLayerName;
                int requiredMask = 1 << layer;
                if ((groundLayerMask.value & requiredMask) == 0)
                    return "Ground LayerMask does not include layer: " + requiredGroundLayerName;
                if (requireExclusiveGroundLayer && groundLayerMask.value != requiredMask)
                    return "Ground LayerMask must contain only layer: " + requiredGroundLayerName;
                if (screenRayDistance <= 0f) return "screenRayDistance must be greater than zero.";
                if (verticalSampleHalfHeight <= 0f) return "verticalSampleHalfHeight must be greater than zero.";
                return string.Empty;
            }
        }

        /// <summary>
        /// Explicit scene-binding helper. It never creates or edits a project layer.
        /// </summary>
        public bool ConfigureMaskFromRequiredLayer()
        {
            int layer = RequiredGroundLayer;
            if (layer < 0) return false;
            groundLayerMask = 1 << layer;
            return true;
        }

        public bool TryRaycastScreen(
            Camera camera,
            Vector2 screenPoint,
            out RaycastHit groundHit,
            int pointerId = -1,
            bool rejectPointerOverUi = true)
        {
            groundHit = default;
            if (camera == null || !IsConfigured) return false;
            if (rejectPointerOverUi && PointerIsOverUi(pointerId)) return false;
            return TryRaycastGround(camera.ScreenPointToRay(screenPoint), screenRayDistance, out groundHit);
        }

        public bool TryRaycastGround(Ray ray, float maxDistance, out RaycastHit groundHit)
        {
            groundHit = default;
            if (!IsConfigured || maxDistance <= 0f) return false;

            RaycastHit[] hits = Physics.RaycastAll(ray, maxDistance, groundLayerMask, triggerInteraction);
            bool found = false;
            float bestDistance = float.PositiveInfinity;
            foreach (RaycastHit candidate in hits)
            {
                if (!IsSupportedGroundCollider(candidate.collider)) continue;
                if (candidate.distance >= bestDistance) continue;
                bestDistance = candidate.distance;
                groundHit = candidate;
                found = true;
            }
            return found;
        }

        public bool TrySampleSurface(Vector3 worldPosition, out RaycastHit groundHit)
        {
            Vector3 origin = worldPosition + Vector3.up * verticalSampleHalfHeight;
            var ray = new Ray(origin, Vector3.down);
            return TryRaycastGround(ray, verticalSampleHalfHeight * 2f, out groundHit);
        }

        public bool TrySampleHeight(Vector3 worldPosition, out float worldY, out Vector3 normal)
        {
            if (TrySampleSurface(worldPosition, out RaycastHit hit))
            {
                worldY = hit.point.y;
                normal = hit.normal;
                return true;
            }
            worldY = 0f;
            normal = Vector3.up;
            return false;
        }

        public bool IsSupportedGroundCollider(Collider value)
        {
            if (value == null || !value.enabled || !value.gameObject.activeInHierarchy) return false;
            int layerBit = 1 << value.gameObject.layer;
            if ((groundLayerMask.value & layerBit) == 0) return false;
            int requiredLayer = RequiredGroundLayer;
            if (requireExclusiveGroundLayer && requiredLayer >= 0 && value.gameObject.layer != requiredLayer)
                return false;
            return value is TerrainCollider || value is MeshCollider;
        }

        private static bool PointerIsOverUi(int pointerId)
        {
            EventSystem system = EventSystem.current;
            if (system == null) return false;
            return pointerId >= 0
                ? system.IsPointerOverGameObject(pointerId)
                : system.IsPointerOverGameObject();
        }

        private void OnValidate()
        {
            screenRayDistance = Mathf.Max(1f, screenRayDistance);
            verticalSampleHalfHeight = Mathf.Max(1f, verticalSampleHalfHeight);
        }
    }
}
