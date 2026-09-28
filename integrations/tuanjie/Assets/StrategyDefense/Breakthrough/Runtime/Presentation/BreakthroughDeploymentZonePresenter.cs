using UnityEngine;
using UnityEngine.UI;

namespace StrategyDefense.Breakthrough
{
    public sealed class BreakthroughDeploymentZonePresenter : MonoBehaviour
    {
        public string zoneId;
        public Renderer ringRenderer;
        public Renderer fillRenderer;
        public TextMesh shortLabel;
        public Text screenLabel;
        public RectTransform screenLabelCanvas;
        public Renderer blockedMarkerRenderer;
        public Color availableColor = new Color(0.1f, 0.78f, 1f, 0.9f);
        public Color selectedColor = new Color(0.3f, 1f, 0.75f, 1f);
        public Color fillColor = new Color(0.08f, 0.68f, 1f, 0.24f);
        public Color blockedColor = new Color(1f, 0.19f, 0.08f, 0.96f);
        [Min(0.5f)] public float blockedFeedbackSeconds = 2f;

        private Material runtimeRingMaterial;
        private Material runtimeFillMaterial;
        private Material runtimeBlockedMaterial;
        private Vector3 ringBaseScale;
        private Vector3 fillBaseScale;
        private Vector3 blockedBaseScale;
        private float highlightScale = 1f;
        private float blockedUntil;
        private bool highlighted;
        private Camera worldCamera;

        private void Awake()
        {
            if (ringRenderer == null) ringRenderer = GetComponentInChildren<Renderer>(true);
            if (ringRenderer != null)
            {
                runtimeRingMaterial = new Material(ringRenderer.sharedMaterial);
                ringRenderer.sharedMaterial = runtimeRingMaterial;
                ringBaseScale = ringRenderer.transform.localScale;
            }
            if (fillRenderer != null && fillRenderer.sharedMaterial != null)
            {
                runtimeFillMaterial = new Material(fillRenderer.sharedMaterial);
                fillRenderer.sharedMaterial = runtimeFillMaterial;
                fillBaseScale = fillRenderer.transform.localScale;
            }
            if (blockedMarkerRenderer != null && blockedMarkerRenderer.sharedMaterial != null)
            {
                runtimeBlockedMaterial = new Material(blockedMarkerRenderer.sharedMaterial);
                blockedMarkerRenderer.sharedMaterial = runtimeBlockedMaterial;
                blockedBaseScale = blockedMarkerRenderer.transform.localScale;
                blockedMarkerRenderer.gameObject.SetActive(false);
            }
            worldCamera = Camera.main;
            SetHighlightVisible(false);
        }

        private void Update()
        {
            if (highlighted && ringRenderer != null)
            {
                float pulse = 1f + Mathf.Sin(Time.unscaledTime * 4.6f) * 0.035f;
                ringRenderer.transform.localScale = new Vector3(
                    ringBaseScale.x * highlightScale * pulse,
                    ringBaseScale.y,
                    ringBaseScale.z * highlightScale * pulse);
            }

            if (shortLabel != null && shortLabel.gameObject.activeSelf)
            {
                if (worldCamera == null) worldCamera = Camera.main;
                if (worldCamera != null)
                    shortLabel.transform.rotation = Quaternion.LookRotation(
                        shortLabel.transform.position - worldCamera.transform.position,
                        Vector3.up);
            }

            if (screenLabel != null && screenLabel.gameObject.activeSelf)
            {
                if (worldCamera == null) worldCamera = Camera.main;
                if (worldCamera != null && screenLabelCanvas != null)
                {
                    Vector3 screen = worldCamera.WorldToScreenPoint(transform.position + Vector3.up * 2.4f);
                    bool visible = screen.z > 0f;
                    screenLabel.enabled = visible;
                    if (visible)
                    {
                        Rect canvasRect = screenLabelCanvas.rect;
                        float x = screen.x / Mathf.Max(1f, Screen.width) * canvasRect.width;
                        float y = screen.y / Mathf.Max(1f, Screen.height) * canvasRect.height + 12f;
                        screenLabel.rectTransform.anchoredPosition = new Vector2(
                            Mathf.Clamp(x - screenLabel.rectTransform.sizeDelta.x * 0.5f,
                                8f, canvasRect.width - screenLabel.rectTransform.sizeDelta.x - 8f),
                            Mathf.Clamp(y, 154f, canvasRect.height - 116f));
                    }
                }
            }

            if (blockedMarkerRenderer == null || !blockedMarkerRenderer.gameObject.activeSelf) return;
            if (Time.unscaledTime >= blockedUntil)
            {
                blockedMarkerRenderer.gameObject.SetActive(false);
                return;
            }
            float blockedPulse = 0.82f + Mathf.PingPong(Time.unscaledTime * 2.8f, 0.38f);
            blockedMarkerRenderer.transform.localScale = new Vector3(
                blockedBaseScale.x * blockedPulse,
                blockedBaseScale.y,
                blockedBaseScale.z * blockedPulse);
        }

        public void Apply(bool active, bool roleSelected, float legalRadius, float zoneRadius)
        {
            gameObject.SetActive(active);
            if (!active) return;

            // Deployment markers are an input affordance rather than permanent
            // map decoration. Both authoritative zones become fully readable as
            // soon as a card is selected, and disappear again when selection is
            // cleared without altering the Simulation's active-zone state.
            highlighted = roleSelected;
            highlightScale = roleSelected && zoneRadius > 0.001f
                ? Mathf.Clamp01(legalRadius / zoneRadius)
                : 1f;
            SetHighlightVisible(roleSelected);
            if (!roleSelected && blockedMarkerRenderer != null)
                blockedMarkerRenderer.gameObject.SetActive(false);
            SetMaterialColor(runtimeRingMaterial, roleSelected ? selectedColor : availableColor);
            SetMaterialColor(runtimeFillMaterial, fillColor);
            if (shortLabel != null) shortLabel.color = selectedColor;
            if (fillRenderer != null && fillBaseScale != Vector3.zero)
            {
                fillRenderer.transform.localScale = new Vector3(
                    fillBaseScale.x * highlightScale,
                    fillBaseScale.y,
                    fillBaseScale.z * highlightScale);
            }
        }

        public void ShowBlocked(Vector3 worldPosition)
        {
            if (blockedMarkerRenderer == null || !gameObject.activeInHierarchy) return;
            blockedMarkerRenderer.transform.position = worldPosition + Vector3.up * 0.12f;
            blockedMarkerRenderer.transform.localScale = blockedBaseScale;
            SetMaterialColor(runtimeBlockedMaterial, blockedColor);
            blockedMarkerRenderer.gameObject.SetActive(true);
            blockedUntil = Time.unscaledTime + blockedFeedbackSeconds;
        }

        public void ResetForMatch()
        {
            blockedUntil = 0f;
            highlighted = false;
            highlightScale = 1f;
            SetHighlightVisible(false);
            if (blockedMarkerRenderer != null)
                blockedMarkerRenderer.gameObject.SetActive(false);
        }

        private void SetHighlightVisible(bool value)
        {
            if (ringRenderer != null)
            {
                ringRenderer.gameObject.SetActive(value);
                if (ringBaseScale != Vector3.zero)
                    ringRenderer.transform.localScale = value
                        ? new Vector3(
                            ringBaseScale.x * highlightScale,
                            ringBaseScale.y,
                            ringBaseScale.z * highlightScale)
                        : ringBaseScale;
            }
            if (fillRenderer != null)
            {
                fillRenderer.gameObject.SetActive(value);
                if (!value && fillBaseScale != Vector3.zero)
                    fillRenderer.transform.localScale = fillBaseScale;
            }
            if (shortLabel != null) shortLabel.gameObject.SetActive(value);
            if (screenLabel != null) screenLabel.gameObject.SetActive(value);
        }

        private static void SetMaterialColor(Material material, Color color)
        {
            if (material == null) return;
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", color);
            if (material.HasProperty("_Color")) material.SetColor("_Color", color);
        }
    }
}
