using System;
using StrategyDefense.G45;
using UnityEngine;

namespace StrategyDefense.NO328
{
    /// <summary>
    /// Deterministic inventory for the generated production scene. It makes the
    /// source provenance, canonical definition and runtime bindings inspectable
    /// without moving any gameplay rule into scene objects.
    /// </summary>
    public sealed class NO328ProductionSceneManifest : MonoBehaviour
    {
        [Header("Immutable source provenance")]
        public string sourceSceneAssetPath;
        public string productionSceneAssetPath;
        public string canonicalDefinitionProjectPath;
        public string streamingAssetsRelativePath;
        public string canonicalLayoutId;
        public string canonicalLayoutVersion;
        public string canonicalContentHash;

        [Header("Generated scene inventory")]
        public int environmentRendererCount;
        public int convertedMaterialCount;
        public int groundMeshColliderCount;
        public int disabledAuthorCameraCount;
        public int disabledAuthorAudioListenerCount;
        public int disabledAuthorBehaviourCount;
        public int groundLayer;
        public Bounds environmentBounds;

        [Header("Read-only presentation bindings")]
        public NO328SceneMarker[] sceneAnchors = Array.Empty<NO328SceneMarker>();
        public NO328SceneMarker[] objectiveMarkers = Array.Empty<NO328SceneMarker>();
        public NO328SceneMarker[] deploymentMarkers = Array.Empty<NO328SceneMarker>();
        public NO328SceneMarker[] aiMarkers = Array.Empty<NO328SceneMarker>();
        public NO328SceneMarker[] cameraBoundMarkers = Array.Empty<NO328SceneMarker>();
        public NO328SceneMarker[] navigationMarkers = Array.Empty<NO328SceneMarker>();
        public G45ObjectivePresenter[] objectivePresenters = Array.Empty<G45ObjectivePresenter>();
        public G45DeploymentZonePresenter[] deploymentPresenters = Array.Empty<G45DeploymentZonePresenter>();
        public NO328MapGameplayDefinitionLoader definitionLoader;
        public NO328MapCoordinateAdapter coordinateAdapter;
        public NO328GroundSurfaceRaycaster groundSurface;
        public G45GameplayBridgeClient gameplayBridge;
        public G45PresentationController presentation;
        public G45ChineseHud hud;
        public G45CameraController cameraController;
        public G45RuntimeEvidence evidence;
    }
}
