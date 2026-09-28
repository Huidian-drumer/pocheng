using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using StrategyDefense.ToonyPeopleProduction;
using UnityEngine;

namespace StrategyDefense.G45
{
    public sealed class G45PresentationController : MonoBehaviour
    {
        [Serializable]
        private sealed class UnitVisual
        {
            public string unitId;
            public int formationIndex;
            public string faction;
            public GameObject root;
            public UnitPresentation presentation;
            public Vector3 fromPosition;
            public Vector3 targetPosition;
            public Quaternion fromRotation;
            public Quaternion targetRotation;
            public float blend;
            public bool alive = true;
            public float deathVisibleUntil;
            public long lastSeenSequence;
            public string animationIntent;
        }

        public G45MapCoordinateAdapter coordinates;
        public Transform unitRoot;
        public GameObject infantryPrefab;
        public GameObject spearmanPrefab;
        public GameObject archerPrefab;
        public GameObject shieldPrefab;
        public G45ObjectivePresenter[] objectivePresenters = Array.Empty<G45ObjectivePresenter>();
        public G45DeploymentZonePresenter[] deploymentZonePresenters = Array.Empty<G45DeploymentZonePresenter>();
        [Tooltip("When enabled, objective and deployment-zone layout comes from each gameplay snapshot. Legacy G45 scenes keep their authored layout while this is disabled.")]
        public bool useSnapshotMapLayout;
        [Range(2f, 30f)] public float interpolationSpeed = 12f;

        private readonly Dictionary<string, UnitVisual> units = new Dictionary<string, UnitVisual>();
        private readonly Dictionary<string, G45ObjectivePresenter> objectives = new Dictionary<string, G45ObjectivePresenter>();
        private readonly Dictionary<string, G45DeploymentZonePresenter> zones = new Dictionary<string, G45DeploymentZonePresenter>();
        private G45GameplaySnapshotDto latestSnapshot;

        public G45GameplaySnapshotDto LatestSnapshot => latestSnapshot;

        private void Awake()
        {
            if (unitRoot == null)
            {
                var root = new GameObject("Runtime Units");
                root.transform.SetParent(transform, false);
                unitRoot = root.transform;
            }
            objectives.Clear();
            foreach (G45ObjectivePresenter presenter in objectivePresenters.Where(item => item != null))
            {
                objectives[presenter.objectiveId] = presenter;
            }
            zones.Clear();
            foreach (G45DeploymentZonePresenter presenter in deploymentZonePresenters.Where(item => item != null))
            {
                zones[presenter.rallyId] = presenter;
            }
        }

        private void Update()
        {
            float step = 1f - Mathf.Exp(-interpolationSpeed * Time.unscaledDeltaTime);
            foreach (UnitVisual visual in units.Values)
            {
                if (visual.root == null) continue;
                if (!visual.alive && visual.root.activeSelf && Time.unscaledTime >= visual.deathVisibleUntil)
                {
                    visual.root.SetActive(false);
                    continue;
                }
                if (!visual.root.activeSelf) continue;
                visual.blend = Mathf.Clamp01(visual.blend + step);
                visual.root.transform.position = Vector3.Lerp(visual.root.transform.position, visual.targetPosition, step);
                visual.root.transform.rotation = Quaternion.Slerp(visual.root.transform.rotation, visual.targetRotation, step);
            }
        }

        public void ApplySnapshot(G45GameplaySnapshotDto snapshot)
        {
            if (snapshot == null || coordinates == null) return;
            latestSnapshot = snapshot;
            long sequence = snapshot.snapshotSequence;

            var combined = new Dictionary<string, G45UnitDto>(StringComparer.Ordinal);
            if (snapshot.units != null)
            {
                foreach (G45UnitDto unit in snapshot.units.Where(item => item != null && !string.IsNullOrEmpty(item.unitId)))
                {
                    combined[unit.unitId] = unit;
                }
            }
            if (snapshot.visibleEnemyUnits != null)
            {
                foreach (G45UnitDto unit in snapshot.visibleEnemyUnits.Where(item => item != null && !string.IsNullOrEmpty(item.unitId)))
                {
                    combined[unit.unitId] = unit;
                }
            }

            foreach (G45UnitDto state in combined.Values)
            {
                UnitVisual visual = EnsureVisual(state);
                if (visual == null) continue;
                visual.lastSeenSequence = sequence;
                bool justDied = visual.alive && !state.alive;
                if (justDied)
                {
                    visual.deathVisibleUntil = Time.unscaledTime + 2.25f;
                    visual.presentation.PlayDeath();
                }
                bool factionVisible = state.visible || string.Equals(state.faction, "BLUE", StringComparison.OrdinalIgnoreCase);
                bool shouldShow = (state.alive && factionVisible) || (!state.alive && Time.unscaledTime < visual.deathVisibleUntil);
                visual.root.SetActive(shouldShow);
                visual.fromPosition = visual.root.transform.position;
                visual.targetPosition = UnitWorldPosition(state);
                visual.fromRotation = visual.root.transform.rotation;
                visual.targetRotation = Quaternion.Euler(0f, state.facing, 0f);
                visual.blend = 0f;
                ApplySteadyAnimation(visual, state);
                visual.alive = state.alive;
            }

            foreach (UnitVisual visual in units.Values)
            {
                if (visual.lastSeenSequence == sequence) continue;
                if (string.Equals(visual.faction, "RED", StringComparison.OrdinalIgnoreCase) &&
                    (visual.alive || Time.unscaledTime >= visual.deathVisibleUntil)) visual.root.SetActive(false);
            }

            G45ObjectiveDto[] objectiveStates = snapshot.objectives != null && snapshot.objectives.Length > 0
                ? snapshot.objectives
                : snapshot.publicObjectiveState;
            if (objectiveStates != null)
            {
                foreach (G45ObjectiveDto objective in objectiveStates.Where(item => item != null))
                {
                    if (!objectives.TryGetValue(objective.objectiveId, out G45ObjectivePresenter presenter)) continue;
                    if (useSnapshotMapLayout && objective.position2D != null && objective.radius > 0f)
                    {
                        presenter.ApplyLayout(
                            coordinates.GameplayToWorld(objective.position2D),
                            coordinates.GameplayRadiusToWorld(objective.radius));
                    }
                    presenter.Apply(objective);
                }
            }

            var active = (snapshot.activeDeploymentZones ?? Array.Empty<G45DeploymentZoneDto>())
                .Where(item => item != null && !string.IsNullOrEmpty(item.rallyId))
                .GroupBy(item => item.rallyId, StringComparer.Ordinal)
                .ToDictionary(group => group.Key, group => group.First(), StringComparer.Ordinal);
            bool selected = snapshot.deployment != null && !string.IsNullOrEmpty(snapshot.deployment.selectedRole);
            foreach (KeyValuePair<string, G45DeploymentZonePresenter> pair in zones)
            {
                bool isActive = active.TryGetValue(pair.Key, out G45DeploymentZoneDto zone);
                if (useSnapshotMapLayout && isActive && zone.center != null && zone.radius > 0f)
                {
                    pair.Value.ApplyLayout(
                        coordinates.GameplayToWorld(zone.center),
                        coordinates.GameplayRadiusToWorld(zone.radius));
                }
                pair.Value.Apply(isActive, selected);
            }
        }

        public void ApplyEvents(G45PresentationEventDto[] events)
        {
            if (events == null) return;
            foreach (G45PresentationEventDto evt in events.Where(item => item != null))
            {
                if (!string.IsNullOrEmpty(evt.objectiveId) && objectives.TryGetValue(evt.objectiveId, out G45ObjectivePresenter objective))
                {
                    switch (evt.kind)
                    {
                        case "OBJECTIVE_CAPTURE_STARTED":
                            objective.TriggerFeedback(new Color(0.15f, 0.75f, 1f, 0.95f), 0.8f);
                            break;
                        case "OBJECTIVE_CONTESTED":
                            objective.TriggerFeedback(new Color(1f, 0.72f, 0.12f, 0.98f), 1f);
                            break;
                        case "OBJECTIVE_CAPTURED":
                            objective.TriggerFeedback(new Color(0.32f, 1f, 0.52f, 0.98f), 1.35f);
                            break;
                        case "RALLY_USED":
                            objective.TriggerFeedback(new Color(0.12f, 0.82f, 1f, 1f), 1.4f);
                            break;
                        case "RALLY_COMMAND_USED":
                            objective.TriggerFeedback(new Color(0.12f, 0.82f, 1f, 1f), 1.4f);
                            ShowRallyDirection(objective.transform.position);
                            break;
                    }
                }
                else if (evt.kind == "CORE_SUCCESS" && objectives.TryGetValue("COMMAND", out G45ObjectivePresenter command))
                {
                    command.TriggerFeedback(new Color(0.32f, 1f, 0.52f, 1f), 2f);
                }

                if (string.IsNullOrEmpty(evt.unitId) || !units.TryGetValue(evt.unitId, out UnitVisual visual)) continue;
                switch (evt.kind)
                {
                    case "ATTACK_STARTED":
                        visual.presentation.PlayAttack();
                        break;
                    case "HIT":
                        visual.presentation.PlayHit();
                        break;
                    case "UNIT_DIED":
                        visual.root.SetActive(true);
                        visual.deathVisibleUntil = Time.unscaledTime + 2.25f;
                        visual.presentation.PlayDeath();
                        visual.alive = false;
                        break;
                }
            }
        }

        private void ShowRallyDirection(Vector3 target)
        {
            Vector3 origin = Vector3.zero;
            int count = 0;
            foreach (UnitVisual visual in units.Values)
            {
                if (!visual.alive || visual.root == null || !visual.root.activeInHierarchy ||
                    !string.Equals(visual.faction, "BLUE", StringComparison.OrdinalIgnoreCase)) continue;
                origin += visual.root.transform.position;
                count += 1;
            }
            if (count == 0) return;
            origin /= count;
            origin.y += 0.55f;
            target.y += 0.55f;

            GameObject feedback = new GameObject("Rally Direction Feedback");
            feedback.transform.SetParent(transform, false);
            LineRenderer line = feedback.AddComponent<LineRenderer>();
            line.useWorldSpace = true;
            line.positionCount = 2;
            line.SetPosition(0, origin);
            line.SetPosition(1, target);
            line.startWidth = 0.16f;
            line.endWidth = 0.05f;
            line.numCapVertices = 4;
            Shader shader = Shader.Find("Universal Render Pipeline/Unlit") ?? Shader.Find("Sprites/Default");
            line.material = new Material(shader);
            line.startColor = new Color(0.15f, 0.78f, 1f, 0.95f);
            line.endColor = new Color(0.45f, 0.92f, 1f, 0.95f);
            StartCoroutine(FadeAndDestroy(line, feedback, 1.25f));
        }

        private static IEnumerator FadeAndDestroy(LineRenderer line, GameObject root, float duration)
        {
            float started = Time.unscaledTime;
            while (root != null && Time.unscaledTime - started < duration)
            {
                float alpha = 1f - Mathf.Clamp01((Time.unscaledTime - started) / duration);
                line.startColor = new Color(0.15f, 0.78f, 1f, alpha);
                line.endColor = new Color(0.45f, 0.92f, 1f, alpha);
                yield return null;
            }
            if (root != null) Destroy(root);
        }

        public G45ObjectivePresenter FindObjective(string objectiveId)
        {
            objectives.TryGetValue(objectiveId, out G45ObjectivePresenter presenter);
            return presenter;
        }

        public G45DeploymentZonePresenter FindZone(string rallyId)
        {
            zones.TryGetValue(rallyId, out G45DeploymentZonePresenter presenter);
            return presenter;
        }

        private UnitVisual EnsureVisual(G45UnitDto state)
        {
            if (units.TryGetValue(state.unitId, out UnitVisual existing)) return existing;
            GameObject prefab = PrefabForRole(state.role);
            if (prefab == null) return null;
            Vector3 position = UnitWorldPosition(state);
            GameObject instance = Instantiate(prefab, position, Quaternion.Euler(0f, state.facing, 0f), unitRoot);
            instance.name = "PRESENTATION_" + state.unitId;
            UnitPresentation presentation = instance.GetComponent<UnitPresentation>();
            if (presentation == null) presentation = instance.GetComponentInChildren<UnitPresentation>(true);
            if (presentation == null)
            {
                Destroy(instance);
                return null;
            }
            presentation.SetAutomaticDistanceUpdates(true);
            presentation.SetFaction(string.Equals(state.faction, "BLUE", StringComparison.OrdinalIgnoreCase)
                ? FactionVisual.Blue
                : FactionVisual.Red);
            presentation.PlayState(UnitAnimationState.Idle);
            var visual = new UnitVisual
            {
                unitId = state.unitId,
                formationIndex = state.formationIndex,
                faction = state.faction,
                root = instance,
                presentation = presentation,
                fromPosition = position,
                targetPosition = position,
                fromRotation = instance.transform.rotation,
                targetRotation = instance.transform.rotation,
                blend = 1f,
                alive = state.alive,
                animationIntent = string.Empty
            };
            units.Add(state.unitId, visual);
            return visual;
        }

        private Vector3 UnitWorldPosition(G45UnitDto state)
        {
            Vector3 centre = coordinates.GameplayToWorld(state.position2D);
            Vector3 localOffset = FormationOffset(state.formationIndex);
            Vector3 rotatedOffset = Quaternion.Euler(0f, state.facing, 0f) * localOffset;
            return centre + rotatedOffset;
        }

        private static Vector3 FormationOffset(int index)
        {
            // Stable six-person squad footprint. Infantry and spearmen contain six
            // members, while five-member roles simply leave the last slot unused.
            // This is presentation spacing only;
            // the authoritative squad position and collision remain in Simulation.
            switch (Mathf.Abs(index) % 6)
            {
                case 0: return new Vector3(-0.34f, 0f, 0.32f);
                case 1: return new Vector3(0f, 0f, 0.32f);
                case 2: return new Vector3(0.34f, 0f, 0.32f);
                case 3: return new Vector3(-0.34f, 0f, -0.24f);
                case 4: return new Vector3(0f, 0f, -0.24f);
                default: return new Vector3(0.34f, 0f, -0.24f);
            }
        }

        private GameObject PrefabForRole(string role)
        {
            switch (role)
            {
                case "infantry": return infantryPrefab;
                case "spearman": return spearmanPrefab;
                case "archer": return archerPrefab;
                case "shield": return shieldPrefab;
                default: return infantryPrefab;
            }
        }

        private static void ApplySteadyAnimation(UnitVisual visual, G45UnitDto state)
        {
            string intent = state.animationIntent ?? state.order ?? "IDLE";
            if (string.Equals(intent, visual.animationIntent, StringComparison.OrdinalIgnoreCase)) return;
            visual.animationIntent = intent;
            if (!state.alive)
            {
                visual.presentation.PlayDeath();
                return;
            }
            if (intent.IndexOf("MOVE", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                visual.presentation.SetMoveSpeed(0.82f);
            }
            else if (intent.IndexOf("RETREAT", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                visual.presentation.SetMoveSpeed(1f);
            }
            else if (intent.IndexOf("ATTACK", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                visual.presentation.PlayAttack();
            }
            else
            {
                visual.presentation.SetMoveSpeed(0f);
            }
        }
    }
}
