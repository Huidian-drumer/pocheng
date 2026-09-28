using StrategyDefense.G45;
using UnityEngine;

namespace StrategyDefense.NO328
{
    /// <summary>
    /// Projects the canonical gameplay XY plane into the scene using the frozen
    /// coordinateMapping vectors. Terrain/mesh height affects presentation Y only;
    /// it never changes gameplay coordinates or topology.
    /// </summary>
    public sealed class NO328MapCoordinateAdapter : G45MapCoordinateAdapter
    {
        public NO328MapGameplayDefinitionLoader definitionLoader;
        public NO328GroundSurfaceRaycaster groundSurface;
        public float presentationHeightOffset = 0.04f;
        public bool rejectClicksOutsidePlayableArea = true;

        public bool IsReady => definitionLoader != null && definitionLoader.IsReady;
        public NO328LayoutHandshake Handshake => IsReady
            ? definitionLoader.Handshake
            : NO328LayoutHandshake.NotReady;
        public string LayoutId => Handshake.LayoutId;
        public string LayoutVersion => Handshake.LayoutVersion;
        public string ContentHash => Handshake.ContentHash;

        public Vector3 GameplayToWorld(NO328Point2Dto point)
        {
            if (point == null || !TryGameplayToWorld(point.x, point.y, out Vector3 world))
                return Vector3.zero;
            return world;
        }

        public override Vector3 GameplayToWorld(G45PointDto point)
        {
            if (point == null) return Vector3.zero;
            return GameplayToWorld(point.x, point.y);
        }

        public override Vector3 GameplayToWorld(float gameX, float gameY)
        {
            return TryGameplayToWorld(gameX, gameY, out Vector3 world)
                ? world
                : base.GameplayToWorld(gameX, gameY);
        }

        public bool TryGameplayToWorld(float gameX, float gameY, out Vector3 world)
        {
            world = Vector3.zero;
            if (!TryGameplayToWorldPlanar(gameX, gameY, out Vector3 mapped)) return false;

            float worldY = mapped.y;
            if (groundSurface != null
                && groundSurface.TrySampleHeight(mapped, out float sampledY, out _))
                worldY = sampledY;
            world = new Vector3(mapped.x, worldY + presentationHeightOffset, mapped.z);
            return true;
        }

        public bool TryGameplayToGround(
            float gameX,
            float gameY,
            out Vector3 world,
            out Vector3 normal)
        {
            world = Vector3.zero;
            normal = Vector3.up;
            if (!TryGameplayToWorldPlanar(gameX, gameY, out Vector3 mapped)) return false;
            if (groundSurface == null
                || !groundSurface.TrySampleHeight(mapped, out float sampledY, out normal))
                return false;
            world = new Vector3(mapped.x, sampledY + presentationHeightOffset, mapped.z);
            return true;
        }

        public bool TryGameplayToWorldPlanar(float gameX, float gameY, out Vector3 world)
        {
            world = Vector3.zero;
            if (!IsReady) return false;
            NO328CoordinateMappingDto mapping = definitionLoader.Definition.coordinateMapping;
            float units = mapping.worldUnitsPerGameplayUnit;
            float xDistance = (gameX - mapping.gameplayOrigin.x) * units;
            float yDistance = (gameY - mapping.gameplayOrigin.y) * units;
            world = ToVector3(mapping.worldOrigin)
                + ToVector3(mapping.gameXWorldAxis) * xDistance
                + ToVector3(mapping.gameYWorldAxis) * yDistance;
            return true;
        }

        public bool TryWorldToGameplay(Vector3 world, out NO328Point2Dto gameplay)
        {
            gameplay = null;
            if (!IsReady) return false;
            NO328CoordinateMappingDto mapping = definitionLoader.Definition.coordinateMapping;
            float determinant = mapping.gameXWorldAxis.x * mapping.gameYWorldAxis.z
                - mapping.gameXWorldAxis.z * mapping.gameYWorldAxis.x;
            if (Mathf.Abs(determinant) <= 0.000001f) return false;

            float deltaX = world.x - mapping.worldOrigin.x;
            float deltaZ = world.z - mapping.worldOrigin.z;
            float xDistance = (deltaX * mapping.gameYWorldAxis.z
                - deltaZ * mapping.gameYWorldAxis.x) / determinant;
            float yDistance = (mapping.gameXWorldAxis.x * deltaZ
                - mapping.gameXWorldAxis.z * deltaX) / determinant;
            float units = mapping.worldUnitsPerGameplayUnit;
            gameplay = new NO328Point2Dto
            {
                x = mapping.gameplayOrigin.x + xDistance / units,
                y = mapping.gameplayOrigin.y + yDistance / units
            };
            return true;
        }

        public override G45PointDto WorldToGameplay(Vector3 world)
        {
            if (!TryWorldToGameplay(world, out NO328Point2Dto gameplay))
                return base.WorldToGameplay(world);
            return new G45PointDto { x = gameplay.x, y = gameplay.y };
        }

        public bool TryScreenPointToGameplay(
            Camera camera,
            Vector2 screenPoint,
            out NO328Point2Dto gameplay,
            out Vector3 groundWorld,
            int pointerId = -1,
            bool rejectPointerOverUi = true)
        {
            gameplay = null;
            groundWorld = Vector3.zero;
            if (!IsReady || groundSurface == null) return false;
            if (!groundSurface.TryRaycastScreen(
                    camera,
                    screenPoint,
                    out RaycastHit hit,
                    pointerId,
                    rejectPointerOverUi))
                return false;
            if (!TryWorldToGameplay(hit.point, out gameplay)) return false;
            if (rejectClicksOutsidePlayableArea
                && !definitionLoader.ContainsPlayablePoint(gameplay))
            {
                gameplay = null;
                return false;
            }
            groundWorld = hit.point;
            return true;
        }

        public bool IsInsidePlayableArea(NO328Point2Dto point)
        {
            return definitionLoader != null && definitionLoader.ContainsPlayablePoint(point);
        }

        public override float GameplayRadiusToWorld(float radius)
        {
            return IsReady
                ? radius * definitionLoader.Definition.coordinateMapping.worldUnitsPerGameplayUnit
                : base.GameplayRadiusToWorld(radius);
        }

        private static Vector3 ToVector3(NO328WorldPoint3Dto value)
        {
            return value == null ? Vector3.zero : new Vector3(value.x, value.y, value.z);
        }
    }
}
