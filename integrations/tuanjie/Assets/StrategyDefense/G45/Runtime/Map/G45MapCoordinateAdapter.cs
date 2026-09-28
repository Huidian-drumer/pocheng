using UnityEngine;

namespace StrategyDefense.G45
{
    /// <summary>
    /// Presentation-only coordinate adapter. TypeScript MapDefinition remains the
    /// topology authority; terrain height only supplies the visual world Y.
    /// </summary>
    public class G45MapCoordinateAdapter : MonoBehaviour
    {
        public const float GameplayOriginX = 750f;
        public const float GameplayOriginY = 540f;
        public const float WorldScale = 0.035f;

        public Terrain terrain;
        public float visualHeightOffset = 0.04f;

        public virtual Vector3 GameplayToWorld(G45PointDto point)
        {
            if (point == null) return Vector3.zero;
            return GameplayToWorld(point.x, point.y);
        }

        public virtual Vector3 GameplayToWorld(float gameX, float gameY)
        {
            float worldX = (gameX - GameplayOriginX) * WorldScale;
            float worldZ = (GameplayOriginY - gameY) * WorldScale;
            float worldY = terrain != null
                ? terrain.SampleHeight(new Vector3(worldX, 0f, worldZ)) + terrain.transform.position.y
                : 0f;
            return new Vector3(worldX, worldY + visualHeightOffset, worldZ);
        }

        public virtual G45PointDto WorldToGameplay(Vector3 world)
        {
            return new G45PointDto
            {
                x = world.x / WorldScale + GameplayOriginX,
                y = GameplayOriginY - world.z / WorldScale
            };
        }

        public virtual float GameplayRadiusToWorld(float radius)
        {
            return radius * WorldScale;
        }
    }
}
