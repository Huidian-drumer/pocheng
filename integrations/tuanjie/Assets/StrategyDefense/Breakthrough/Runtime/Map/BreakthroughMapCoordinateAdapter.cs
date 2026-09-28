using StrategyDefense.G45;
using StrategyDefense.NO328;
using UnityEngine;

namespace StrategyDefense.Breakthrough
{
    /// <summary>
    /// Converts authoritative gameplay XY into Rush_River XZ. Sampled mesh
    /// height affects presentation Y only and never becomes gameplay state.
    /// </summary>
    public sealed class BreakthroughMapCoordinateAdapter : G45MapCoordinateAdapter
    {
        public BreakthroughMapBindingLoader bindingLoader;
        public NO328GroundSurfaceRaycaster groundSurface;
        public float presentationHeightOffset = 0.04f;

        public bool IsReady => bindingLoader != null && bindingLoader.IsReady;

        public override Vector3 GameplayToWorld(float gameX, float gameY)
        {
            return TryGameplayToWorld(gameX, gameY, out Vector3 world)
                ? world
                : base.GameplayToWorld(gameX, gameY);
        }

        public override Vector3 GameplayToWorld(G45PointDto point)
        {
            return point == null ? Vector3.zero : GameplayToWorld(point.x, point.y);
        }

        public Vector3 GameplayToWorld(BreakthroughPoint2Dto point)
        {
            return point == null ? Vector3.zero : GameplayToWorld(point.x, point.y);
        }

        public bool TryGameplayToWorld(float gameX, float gameY, out Vector3 world)
        {
            world = Vector3.zero;
            if (!TryGameplayToWorldPlanar(gameX, gameY, out Vector3 planar)) return false;
            float height = planar.y;
            if (groundSurface != null
                && groundSurface.TrySampleHeight(planar, out float sampledHeight, out _))
                height = sampledHeight;
            world = new Vector3(planar.x, height + presentationHeightOffset, planar.z);
            return true;
        }

        public bool TryGameplayToWorldPlanar(float gameX, float gameY, out Vector3 world)
        {
            world = Vector3.zero;
            if (!IsReady) return false;
            BreakthroughCoordinateMappingDto map = bindingLoader.Definition.coordinateMapping;
            Vector3 origin = World(map.worldOrigin);
            float dx = (gameX - map.gameplayOrigin.x) * map.worldUnitsPerGameplayUnit;
            float dy = (gameY - map.gameplayOrigin.y) * map.worldUnitsPerGameplayUnit;
            world = origin + World(map.gameXWorldAxis) * dx + World(map.gameYWorldAxis) * dy;
            return true;
        }

        public bool TryWorldToGameplay(Vector3 world, out BreakthroughPoint2Dto gameplay)
        {
            gameplay = null;
            if (!IsReady) return false;
            BreakthroughCoordinateMappingDto map = bindingLoader.Definition.coordinateMapping;
            float determinant = map.gameXWorldAxis.x * map.gameYWorldAxis.z
                - map.gameXWorldAxis.z * map.gameYWorldAxis.x;
            if (Mathf.Abs(determinant) <= 0.000001f) return false;
            float deltaX = world.x - map.worldOrigin.x;
            float deltaZ = world.z - map.worldOrigin.z;
            float xDistance = (deltaX * map.gameYWorldAxis.z
                - deltaZ * map.gameYWorldAxis.x) / determinant;
            float yDistance = (map.gameXWorldAxis.x * deltaZ
                - map.gameXWorldAxis.z * deltaX) / determinant;
            gameplay = new BreakthroughPoint2Dto
            {
                x = map.gameplayOrigin.x + xDistance / map.worldUnitsPerGameplayUnit,
                y = map.gameplayOrigin.y + yDistance / map.worldUnitsPerGameplayUnit
            };
            return true;
        }

        public override G45PointDto WorldToGameplay(Vector3 world)
        {
            if (!TryWorldToGameplay(world, out BreakthroughPoint2Dto point))
                return base.WorldToGameplay(world);
            return new G45PointDto { x = point.x, y = point.y };
        }

        public override float GameplayRadiusToWorld(float radius)
        {
            return IsReady
                ? radius * bindingLoader.Definition.coordinateMapping.worldUnitsPerGameplayUnit
                : base.GameplayRadiusToWorld(radius);
        }

        private static Vector3 World(BreakthroughWorldPoint3Dto value)
        {
            return value == null ? Vector3.zero : new Vector3(value.x, value.y, value.z);
        }
    }
}
