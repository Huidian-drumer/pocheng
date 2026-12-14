using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using StrategyDefense.G45;
using UnityEngine;
using UnityEngine.UI;

namespace StrategyDefense.NO328
{
    /// <summary>
    /// Explicit command-line acceptance for the NO328 environment integration.
    /// It invokes real Chinese Button.onClick handlers and projects gameplay
    /// positions through the live camera into G45's real 3D HandleWorldClick
    /// raycast path. It is tool-driven evidence, never a manual playtest.
    /// </summary>
    public sealed class NO328ArtificialUiAcceptanceDriver : MonoBehaviour
    {
        private const string AcceptanceFlag = "-no328AutomatedAcceptance";
        private const string ExpectedMapId = "MAP01_FRONTIER_VILLAGE";
        private const string ExpectedLayoutId = "NO328_RUSH_RIVER_V1";

        private static readonly string[] RequiredScreenshots =
        {
            "01_环境与中文界面.png",
            "02_真实出兵.png",
            "03_道路推进.png",
            "04_次级目标交战.png",
            "05_集结改向.png",
            "06_指挥所结算.png"
        };

        private static readonly Vector2[] DeploymentOffsets =
        {
            new Vector2(0f, 0f),
            new Vector2(0f, -30f),
            new Vector2(-27f, -17f),
            new Vector2(27f, 17f),
            new Vector2(0f, 30f),
            new Vector2(-27f, 17f),
            new Vector2(27f, -17f)
        };

        [Serializable]
        private sealed class AcceptanceDocument
        {
            public string task = "V1_NO328_ENVIRONMENT_FIRST_GAMEPLAY_INTEGRATION";
            public string mode = "ARTIFICIAL_UI_DRIVEN";
            public string commandLineFlag = AcceptanceFlag;
            public string disclaimer = "Tool-driven real Player Chinese UI and live 3D raycast acceptance. This is not USER_MANUAL_PLAYTEST.";
            public string sceneConnection = "Chinese Button.onClick -> Camera projection -> live 3D HandleWorldClick raycast -> G45 bridge -> TypeScript Simulation -> canonical snapshot -> NO328 presentation";
            public string expectedMapId = ExpectedMapId;
            public string expectedLayoutId = ExpectedLayoutId;
            public string observedMapId = "NOT_AVAILABLE";
            public string observedLayoutId = "NOT_AVAILABLE";
            public string observedLayoutVersion = "NOT_AVAILABLE";
            public string observedContentHash = "NOT_AVAILABLE";
            public string resolution = "NOT_AVAILABLE";
            public string continuousVideo = "NO328_真实连续流程.avi";
            public string startedAt;
            public string completedAt;
            public bool completed;
            public bool overallPass;
            public bool illegalDeploymentRejectedWithoutDeduction;
            public bool restartCleanPass;
            public List<PathRecord> paths = new List<PathRecord>();
            public List<string> screenshots = new List<string>();
            public List<string> milestones = new List<string>();
            public List<string> fatalErrors = new List<string>();
        }

        [Serializable]
        private sealed class PathRecord
        {
            public string pathId;
            public string intendedFlow;
            public string startedAt;
            public string completedAt;
            public string matchId;
            public string resultReason = "NOT_REACHED";
            public string status = "RUNNING";
            public bool passed;
            public bool usedActualChineseHudButtons = true;
            public bool usedLive3DRaycastPath = true;
            public int hudButtonInvocations;
            public int worldRaycastInvocations;
            public List<string> milestones = new List<string>();
            public List<string> errors = new List<string>();
        }

        private readonly AcceptanceDocument document = new AcceptanceDocument();
        private G45GameplayBridgeClient bridge;
        private G45ChineseHud hud;
        private G45RuntimeEvidence evidence;
        private G45CameraController cameraController;
        private G45MapCoordinateAdapter coordinates;
        private MethodInfo handleWorldClick;
        private PathRecord currentPath;
        private bool lastWaitSucceeded;
        private bool runFinished;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void CreateWhenExplicitlyRequested()
        {
            if (!AutomatedAcceptanceRequested()) return;
            if (FindObjectOfType<NO328ArtificialUiAcceptanceDriver>() != null) return;
            var root = new GameObject("NO328 ARTIFICIAL_UI_DRIVEN Acceptance");
            DontDestroyOnLoad(root);
            root.AddComponent<NO328ArtificialUiAcceptanceDriver>();
        }

        public static bool AutomatedAcceptanceRequested()
        {
            return Environment.GetCommandLineArgs().Any(argument =>
                string.Equals(argument, AcceptanceFlag, StringComparison.OrdinalIgnoreCase));
        }

        private IEnumerator Start()
        {
            document.startedAt = DateTime.Now.ToString("O");
            yield return ResolveRuntime(50f);
            if (bridge == null || hud == null || evidence == null
                || cameraController == null || coordinates == null || handleWorldClick == null)
            {
                FailFatal("NO328 runtime, evidence, or 3D click entry point was unavailable within 50 seconds.");
                FinishAndExit();
                yield break;
            }

            try
            {
                evidence.ConfigureOutputProfile(
                    document.continuousVideo,
                    "NO328_WINDOWS_RUNTIME_METRICS.json");
            }
            catch (Exception exception)
            {
                FailFatal("Unable to configure NO328 evidence output: " + exception.Message);
                FinishAndExit();
                yield break;
            }

            yield return WaitForResolution(1280, 720, 12f);
            if (!lastWaitSucceeded)
            {
                FailFatal("Windows runtime did not reach the required 1280x720 evidence resolution.");
                FinishAndExit();
                yield break;
            }

            yield return WaitFor(
                () => bridge.Connected && bridge.Snapshot != null
                    && bridge.Snapshot.halfPhase == "PREPARATION",
                50f,
                "实时桥连接且进入战前准备");
            if (!lastWaitSucceeded || !ValidateCanonicalSnapshot())
            {
                if (lastWaitSucceeded) FailFatal("Snapshot did not match the frozen NO328 map/layout handshake.");
                else FailFatal("The local gameplay bridge did not expose a PREPARATION snapshot.");
                FinishAndExit();
                yield break;
            }

            yield return EnsureNorthWestPreparation();
            if (document.fatalErrors.Count > 0)
            {
                FinishAndExit();
                yield break;
            }

            SaveDocument();
            yield return RunPathA();
            FinalizeInterruptedPath();
            yield return PrepareNextRun();
            if (document.fatalErrors.Count == 0)
            {
                yield return RunPathB();
                FinalizeInterruptedPath();
                yield return PrepareNextRun();
            }
            if (document.fatalErrors.Count == 0)
            {
                yield return RunPathC();
                FinalizeInterruptedPath();
            }

            document.completed = true;
            document.completedAt = DateTime.Now.ToString("O");
            bool exactScreenshots = RequiredScreenshots.All(document.screenshots.Contains)
                && document.screenshots.Count == RequiredScreenshots.Length;
            document.overallPass = document.fatalErrors.Count == 0
                && document.paths.Count == 3
                && document.paths.All(path => path.passed)
                && document.illegalDeploymentRejectedWithoutDeduction
                && document.restartCleanPass
                && exactScreenshots;
            if (!exactScreenshots)
                FailFatal("The NO328 run did not produce exactly the six required named screenshots.");
            SaveDocument();
            yield return new WaitForSecondsRealtime(1f);
            FinishAndExit();
        }

        private IEnumerator ResolveRuntime(float timeoutSeconds)
        {
            float deadline = Time.realtimeSinceStartup + timeoutSeconds;
            while (Time.realtimeSinceStartup < deadline)
            {
                bridge = bridge != null ? bridge : FindObjectOfType<G45GameplayBridgeClient>();
                hud = hud != null ? hud : FindObjectOfType<G45ChineseHud>();
                evidence = evidence != null ? evidence : FindObjectOfType<G45RuntimeEvidence>();
                cameraController = cameraController != null
                    ? cameraController
                    : FindObjectOfType<G45CameraController>();
                coordinates = coordinates != null
                    ? coordinates
                    : FindObjectOfType<NO328MapCoordinateAdapter>();
                if (coordinates == null) coordinates = FindObjectOfType<G45MapCoordinateAdapter>();
                if (handleWorldClick == null)
                {
                    handleWorldClick = typeof(G45GameplayBridgeClient).GetMethod(
                        "HandleWorldClick",
                        BindingFlags.Instance | BindingFlags.NonPublic);
                }
                if (bridge != null && hud != null && evidence != null
                    && cameraController != null && coordinates != null && handleWorldClick != null)
                    yield break;
                yield return null;
            }
        }

        private IEnumerator RunPathA()
        {
            currentPath = BeginPath(
                "PATH_A",
                "北侧单方向出兵 -> 次级目标兵营 -> 指挥所结算");

            cameraController.ShowOverview();
            yield return new WaitForSecondsRealtime(0.55f);
            yield return CaptureRequired(1);
            cameraController.ReturnHome();

            yield return StartCombat();
            if (!PathCanContinue()) yield break;
            yield return VerifyIllegalDeploymentRejected();
            if (!PathCanContinue()) yield break;

            yield return DeployRoleAt("shield", "NORTH_RALLY");
            if (!PathCanContinue()) yield break;
            yield return DeployRoleAt("archer", "NORTH_RALLY");
            if (!PathCanContinue()) yield break;

            yield return WaitFor(
                () => BlueAliveUnitCount() > 0,
                12f,
                "Gameplay Spawn 已产生可见蓝方3D部队");
            FocusFirstBlueUnit(12.5f);
            yield return new WaitForSecondsRealtime(0.45f);
            yield return CaptureRequired(2);

            yield return DeployAllRemaining(new[] { "NORTH_RALLY" });
            if (!PathCanContinue()) yield break;
            yield return WaitFor(
                HasAutomaticCombat,
                220f,
                "部队抵达兵营方向并进入自动攻击");
            if (!lastWaitSucceeded)
                AddPathError("PATH A did not expose automatic combat on the Barracks route.");
            yield return WaitFor(
                () => ObjectiveIsBeingTaken("BARRACKS"),
                260f,
                "兵营发生争夺或被我方占领");
            if (!lastWaitSucceeded)
                AddPathError("PATH A did not expose capture progress at the Barracks secondary objective.");
            FocusObjective("BARRACKS", 11.5f);
            yield return new WaitForSecondsRealtime(0.45f);
            yield return CaptureRequired(4);

            yield return WaitForResultAndClosePath(520f);
        }

        private IEnumerator RunPathB()
        {
            currentPath = BeginPath(
                "PATH_B",
                "西侧先遣 -> 北侧后续投入 -> N/W 两方向道路推进 -> 结果");
            yield return StartCombat();
            if (!PathCanContinue()) yield break;

            yield return DeployRoleAt("infantry", "WEST_RALLY");
            yield return DeployRoleAt("archer", "WEST_RALLY");
            if (!PathCanContinue()) yield break;
            yield return new WaitForSecondsRealtime(2.5f);
            yield return DeployRoleAt("shield", "NORTH_RALLY");
            yield return DeployRoleAt("spearman", "NORTH_RALLY");
            if (!PathCanContinue()) yield break;

            yield return WaitFor(HasNorthWestTaskSeparation, 30f, "North/West 两方向任务同时存在");
            if (!lastWaitSucceeded)
                AddPathError("PATH B did not preserve distinct North/West objective intents.");
            cameraController.ShowOverview();
            yield return new WaitForSecondsRealtime(0.55f);
            yield return CaptureRequired(3);
            cameraController.ReturnHome();

            yield return DeployAllRemaining(new[] { "WEST_RALLY", "NORTH_RALLY" });
            if (!PathCanContinue()) yield break;
            yield return WaitForResultAndClosePath(520f);
        }

        private IEnumerator RunPathC()
        {
            currentPath = BeginPath(
                "PATH_C",
                "N/W 正常出兵 -> 中文集结 -> 工坊改向 -> 指挥所结果");
            yield return StartCombat();
            if (!PathCanContinue()) yield break;

            yield return DeployRoleAt("shield", "NORTH_RALLY");
            yield return DeployRoleAt("archer", "NORTH_RALLY");
            yield return DeployRoleAt("infantry", "WEST_RALLY");
            yield return DeployRoleAt("spearman", "WEST_RALLY");
            if (!PathCanContinue()) yield break;

            if (!ClickHudButton("Button 集结"))
            {
                AddPathError("The actual Chinese 集结 Button was unavailable.");
                yield break;
            }
            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.deployment != null
                    && bridge.Snapshot.deployment.mode == "RALLY_TARGET",
                12f,
                "集结进入真实目标选择状态");
            if (!lastWaitSucceeded)
            {
                AddPathError("Gameplay did not enter RALLY_TARGET after Button.onClick.");
                yield break;
            }

            FocusObjective("WORKSHOP", 12f);
            yield return new WaitForSecondsRealtime(0.4f);
            if (!InvokeObjectiveRaycast("WORKSHOP"))
            {
                AddPathError("Workshop marker could not be clicked through the live 3D raycast path.");
                yield break;
            }
            yield return WaitFor(RallyRedirectedToWorkshop, 30f, "Gameplay接受集结并将部队改向工坊");
            if (!lastWaitSucceeded)
            {
                AddPathError("The authoritative snapshot did not consume Rally and assign Workshop.");
                yield break;
            }
            yield return new WaitForSecondsRealtime(0.35f);
            yield return CaptureRequired(5);

            yield return DeployAllRemaining(new[] { "NORTH_RALLY", "WEST_RALLY" });
            if (!PathCanContinue()) yield break;
            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.halfPhase == "RESULT",
                520f,
                "Gameplay权威产生指挥所结算");
            if (!lastWaitSucceeded)
                AddPathError("PATH C did not reach RESULT after the Rally redirect.");

            FocusObjective("COMMAND", 11f);
            yield return new WaitForSecondsRealtime(0.55f);
            yield return CaptureRequired(6);
            CloseCurrentPathFromSnapshot();
        }

        private IEnumerator StartCombat()
        {
            if (!HasOnlyNorthWestActiveZones())
            {
                AddPathError("The path did not start with the frozen North/West adjacent rally pair.");
                yield break;
            }
            if (!ClickHudButton("Button 开始进攻"))
            {
                AddPathError("The real Chinese 开始进攻 Button was unavailable.");
                yield break;
            }
            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.halfPhase == "COMBAT",
                15f,
                "Button.onClick进入COMBAT");
            if (!lastWaitSucceeded)
                AddPathError("Gameplay did not enter COMBAT after the Chinese Start button.");
        }

        private IEnumerator EnsureNorthWestPreparation()
        {
            for (int attempt = 0; attempt < 4 && !HasOnlyNorthWestActiveZones(); attempt++)
            {
                string beforeMatch = bridge.Snapshot != null ? bridge.Snapshot.matchId : string.Empty;
                if (!ClickHudButton("Button 更换方向"))
                {
                    FailFatal("The Chinese 更换方向 Button was unavailable while selecting North/West.");
                    yield break;
                }
                yield return WaitFor(
                    () => bridge.Snapshot != null
                        && bridge.Snapshot.halfPhase == "PREPARATION"
                        && !string.Equals(bridge.Snapshot.matchId, beforeMatch, StringComparison.Ordinal),
                    18f,
                    "更换相邻出兵方向");
                if (!lastWaitSucceeded)
                {
                    FailFatal("Changing rally direction did not produce a clean preparation snapshot.");
                    yield break;
                }
            }
            if (!HasOnlyNorthWestActiveZones())
            {
                FailFatal("North/West adjacent deployment zones were not available after four direction changes.");
                yield break;
            }
            AddMilestone("PASS · 当前合法出兵区为 NORTH_RALLY + WEST_RALLY" + SnapshotSuffix());
        }

        private IEnumerator VerifyIllegalDeploymentRejected()
        {
            if (!ClickHudButton("Button 步兵"))
            {
                AddPathError("The Infantry card was unavailable for the illegal-deployment check.");
                yield break;
            }
            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.deployment != null
                    && bridge.Snapshot.deployment.selectedRole == "infantry",
                8f,
                "非法投放前选择步兵");
            if (!lastWaitSucceeded) yield break;

            int rosterBefore = RemainingRosterCount();
            float commandBefore = CommandPointsCurrent();
            G45ObjectiveDto command = Objective("COMMAND");
            if (command == null || command.position2D == null
                || !InvokeGameplayRaycast(command.position2D.x, command.position2D.y, "指挥所非法投放点"))
            {
                AddPathError("The illegal deployment could not enter the live ground raycast path.");
                yield break;
            }
            yield return new WaitForSecondsRealtime(1f);
            int rosterAfter = RemainingRosterCount();
            float commandAfter = CommandPointsCurrent();
            bool selected = bridge.Snapshot != null && bridge.Snapshot.deployment != null
                && bridge.Snapshot.deployment.selectedRole == "infantry";
            // Passive recovery may raise command points during this observation;
            // only a decrease would prove the rejected click charged the player.
            bool commandUnchanged = commandBefore < 0f || commandAfter < 0f
                || commandAfter >= commandBefore - 0.001f;
            bool passed = rosterBefore >= 0 && rosterAfter == rosterBefore
                && commandUnchanged && selected;
            document.illegalDeploymentRejectedWithoutDeduction = passed;
            if (!passed)
            {
                AddPathError("Illegal deployment changed roster, command points, or selected-role state.");
                yield break;
            }
            AddMilestone("PASS · 非法部署未扣待出战队数/军令且保持当前兵种选择" + SnapshotSuffix());
        }

        private IEnumerator DeployRoleAt(string role, string rallyId)
        {
            if (!PathCanContinue()) yield break;
            int rosterBefore = RemainingRosterCount();
            string buttonName = "Button " + ChineseRole(role);
            if (!ClickHudButton(buttonName))
            {
                AddPathError("Role card unavailable: " + buttonName);
                yield break;
            }
            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.deployment != null
                    && bridge.Snapshot.deployment.selectedRole == role,
                8f,
                "选择兵种 " + ChineseRole(role));
            if (!lastWaitSucceeded) yield break;

            G45DeploymentZoneDto zone = ActiveZone(rallyId);
            if (zone == null || zone.center == null)
            {
                AddPathError("Active deployment zone missing: " + rallyId);
                yield break;
            }
            FocusGameplay(zone.center.x, zone.center.y, 13f);
            yield return new WaitForSecondsRealtime(0.32f);
            if (!TryFindOpenDeploymentOffset(zone, role, out Vector2 offset))
            {
                AddPathError("No open presentation point was available in " + rallyId + ".");
                yield break;
            }
            float gameX = zone.center.x + offset.x;
            float gameY = zone.center.y + offset.y;
            if (!InvokeGameplayRaycast(gameX, gameY, rallyId + " " + ChineseRole(role)))
            {
                AddPathError("Live 3D ground raycast was not invoked for " + rallyId + ".");
                yield break;
            }
            yield return WaitFor(
                () => RemainingRosterCount() >= 0 && RemainingRosterCount() < rosterBefore,
                10f,
                ChineseRole(role) + "真实Spawn并减少待出战队数");
            if (!lastWaitSucceeded)
                AddPathError("Deployment was not accepted for " + role + " at " + rallyId + ".");
        }

        private IEnumerator DeployAllRemaining(string[] rallyOrder)
        {
            int safety = 0;
            while (RemainingRosterCount() > 0 && safety < 10 && PathCanContinue())
            {
                G45RosterEntryDto next = bridge.Snapshot.remainingDeploymentRoster[0];
                yield return DeployRoleAt(next.role, rallyOrder[safety % rallyOrder.Length]);
                safety += 1;
            }
            if (RemainingRosterCount() > 0)
                AddPathError("Not all intended reserve squads could be deployed.");
        }

        private IEnumerator PrepareNextRun()
        {
            if (bridge == null || bridge.Snapshot == null)
            {
                FailFatal("Restart could not begin because the current snapshot was unavailable.");
                yield break;
            }
            string previousMatch = bridge.Snapshot.matchId;
            bool clicked;
            if (bridge.Snapshot.halfPhase == "RESULT")
            {
                clicked = ClickHudButton("Button 再来一局");
            }
            else
            {
                clicked = ClickHudButton("Button 更多");
                yield return null;
                clicked = clicked && ClickHudButton("Button 重新开始");
            }
            if (!clicked)
            {
                FailFatal("A real Chinese restart control could not be invoked between paths.");
                yield break;
            }
            yield return WaitFor(
                () => bridge.Snapshot != null
                    && bridge.Snapshot.halfPhase == "PREPARATION"
                    && !string.Equals(bridge.Snapshot.matchId, previousMatch, StringComparison.Ordinal),
                20f,
                "真实中文UI重新开始并获得新Match");
            if (!lastWaitSucceeded)
            {
                FailFatal("Restart did not produce a new PREPARATION match.");
                yield break;
            }

            bool noBlueUnits = bridge.Snapshot.units == null
                || !bridge.Snapshot.units.Any(unit => unit != null && unit.faction == "BLUE");
            bool selectionCleared = bridge.Snapshot.deployment == null
                || string.IsNullOrEmpty(bridge.Snapshot.deployment.selectedRole);
            bool rosterRestored = RemainingRosterCount() > 0;
            bool rallyRestored = bridge.Snapshot.rally == null || bridge.Snapshot.rally.remaining == 1;
            bool clean = noBlueUnits && selectionCleared && rosterRestored && rallyRestored;
            document.restartCleanPass = document.restartCleanPass || clean;
            if (!clean)
            {
                FailFatal("Restart left deployed blue units, selection, roster, or Rally state dirty.");
                yield break;
            }
            AddMilestone("PASS · 重开清理已验证：新match、无蓝方部署、选择清空、Roster/Rally恢复" + SnapshotSuffix());
            yield return EnsureNorthWestPreparation();
        }

        private IEnumerator WaitForResultAndClosePath(float timeoutSeconds)
        {
            yield return WaitFor(
                () => bridge.Snapshot != null && bridge.Snapshot.halfPhase == "RESULT",
                timeoutSeconds,
                "Gameplay权威产生本场结果");
            if (!lastWaitSucceeded)
                AddPathError(currentPath.pathId + " did not reach RESULT within the acceptance timeout.");
            CloseCurrentPathFromSnapshot();
        }

        private IEnumerator CaptureRequired(int oneBasedIndex)
        {
            if (oneBasedIndex < 1 || oneBasedIndex > RequiredScreenshots.Length)
                throw new ArgumentOutOfRangeException(nameof(oneBasedIndex));
            string fileName = RequiredScreenshots[oneBasedIndex - 1];
            yield return evidence.CaptureNamedRuntimeScreenshot(fileName);
            string path = Path.Combine(evidence.EvidenceDirectory, fileName);
            if (!TryReadPngDimensions(path, out int width, out int height)
                || width != 1280 || height != 720)
            {
                AddPathError("Screenshot was not a real 1280x720 PNG: " + fileName);
                yield break;
            }
            if (!document.screenshots.Contains(fileName)) document.screenshots.Add(fileName);
            AddMilestone("SCREENSHOT · " + fileName + " · 1280x720" + SnapshotSuffix());
            SaveDocument();
        }

        private IEnumerator WaitForResolution(int width, int height, float timeoutSeconds)
        {
            lastWaitSucceeded = false;
            float deadline = Time.realtimeSinceStartup + timeoutSeconds;
            while (Time.realtimeSinceStartup < deadline)
            {
                if (Screen.width == width && Screen.height == height)
                {
                    lastWaitSucceeded = true;
                    document.resolution = width + "x" + height;
                    AddMilestone("PASS · Windows Runtime分辨率 " + document.resolution);
                    yield break;
                }
                yield return null;
            }
            document.resolution = Screen.width + "x" + Screen.height;
        }

        private IEnumerator WaitFor(Func<bool> condition, float timeoutSeconds, string milestone)
        {
            lastWaitSucceeded = false;
            float deadline = Time.realtimeSinceStartup + timeoutSeconds;
            while (Time.realtimeSinceStartup < deadline)
            {
                bool passed = false;
                try { passed = condition(); }
                catch (Exception exception)
                {
                    Debug.LogWarning("NO328 acceptance condition error: " + exception.Message);
                }
                if (passed)
                {
                    lastWaitSucceeded = true;
                    AddMilestone("PASS · " + milestone + SnapshotSuffix());
                    yield break;
                }
                yield return null;
            }
            AddMilestone("TIMEOUT · " + milestone + SnapshotSuffix());
        }

        private bool ValidateCanonicalSnapshot()
        {
            G45GameplaySnapshotDto snapshot = bridge.Snapshot;
            if (snapshot == null) return false;
            document.observedMapId = snapshot.mapId ?? string.Empty;
            document.observedLayoutId = snapshot.layoutId ?? string.Empty;
            document.observedLayoutVersion = snapshot.layoutVersion ?? string.Empty;
            document.observedContentHash = snapshot.contentHash ?? string.Empty;
            string loaderMismatch = "loader missing";
            bool loaderMatch = bridge.no328MapDefinition != null
                && bridge.no328MapDefinition.MatchesLayout(
                    snapshot.mapId,
                    snapshot.layoutId,
                    snapshot.layoutVersion,
                    snapshot.contentHash,
                    out loaderMismatch);
            bool strictGround = bridge.no328GroundSurface != null
                && bridge.no328GroundSurface.IsConfigured;
            bool mapAwarePresentation = bridge.presentation != null
                && bridge.presentation.useSnapshotMapLayout;
            bool no328Coordinates = coordinates is NO328MapCoordinateAdapter;
            bool valid = string.Equals(snapshot.mapId, ExpectedMapId, StringComparison.Ordinal)
                && string.Equals(snapshot.layoutId, ExpectedLayoutId, StringComparison.Ordinal)
                && !string.IsNullOrWhiteSpace(snapshot.layoutVersion)
                && !string.IsNullOrWhiteSpace(snapshot.contentHash)
                && loaderMatch && strictGround && mapAwarePresentation && no328Coordinates;
            AddMilestone((valid ? "PASS" : "FAIL")
                + " · canonical snapshot handshake map=" + snapshot.mapId
                + " layout=" + snapshot.layoutId
                + " version=" + snapshot.layoutVersion
                + " contentHash=" + snapshot.contentHash
                + " loader=" + (loaderMatch ? "MATCH" : loaderMismatch)
                + " strictGround=" + strictGround
                + " mapAwarePresentation=" + mapAwarePresentation
                + " no328Coordinates=" + no328Coordinates);
            SaveDocument();
            return valid;
        }

        private bool ClickHudButton(string gameObjectName)
        {
            Button button = FindObjectsOfType<Button>(true)
                .FirstOrDefault(candidate => candidate != null
                    && candidate.gameObject.scene.IsValid()
                    && candidate.gameObject.activeInHierarchy
                    && candidate.gameObject.name == gameObjectName);
            if (button == null || !button.interactable)
            {
                AddMilestone("HUD_BUTTON_UNAVAILABLE · " + gameObjectName);
                return false;
            }
            button.onClick.Invoke();
            if (currentPath != null) currentPath.hudButtonInvocations += 1;
            AddMilestone("HUD_BUTTON_ONCLICK · " + gameObjectName);
            return true;
        }

        private bool InvokeGameplayRaycast(float gameX, float gameY, string description)
        {
            FocusGameplay(gameX, gameY, 13f);
            Vector3 world = coordinates.GameplayToWorld(gameX, gameY) + Vector3.up * 0.08f;
            return InvokeWorldRaycast(world, description);
        }

        private bool InvokeObjectiveRaycast(string objectiveId)
        {
            G45ObjectivePresenter presenter = bridge.presentation != null
                ? bridge.presentation.FindObjective(objectiveId)
                : null;
            if (presenter == null) return false;
            Vector3 world = presenter.hitCollider != null
                ? presenter.hitCollider.bounds.center
                : presenter.transform.position + Vector3.up * 1.5f;
            return InvokeWorldRaycast(world, objectiveId + " Objective Collider");
        }

        private bool InvokeWorldRaycast(Vector3 worldPoint, string description)
        {
            Camera camera = bridge.worldCamera != null ? bridge.worldCamera : Camera.main;
            if (camera == null || handleWorldClick == null) return false;
            Vector3 screen = camera.WorldToScreenPoint(worldPoint);
            if (screen.z <= 0f) return false;
            try
            {
                handleWorldClick.Invoke(bridge, new object[] { new Vector2(screen.x, screen.y) });
                if (currentPath != null) currentPath.worldRaycastInvocations += 1;
                AddMilestone("LIVE_3D_RAYCAST · " + description);
                return true;
            }
            catch (Exception exception)
            {
                AddPathError("Live 3D HandleWorldClick invocation failed: "
                    + exception.GetBaseException().Message);
                return false;
            }
        }

        private bool HasOnlyNorthWestActiveZones()
        {
            G45DeploymentZoneDto[] zones = bridge != null && bridge.Snapshot != null
                && bridge.Snapshot.activeDeploymentZones != null
                ? bridge.Snapshot.activeDeploymentZones
                : Array.Empty<G45DeploymentZoneDto>();
            string[] ids = zones.Where(item => item != null)
                .Select(item => item.rallyId)
                .Where(id => !string.IsNullOrEmpty(id))
                .Distinct()
                .OrderBy(id => id)
                .ToArray();
            return ids.Length == 2 && ids.Contains("NORTH_RALLY") && ids.Contains("WEST_RALLY");
        }

        private bool HasAutomaticCombat()
        {
            return bridge.Snapshot != null && bridge.Snapshot.units != null
                && bridge.Snapshot.units.Any(unit => unit != null && unit.alive
                    && string.Equals(unit.order, "ATTACKING", StringComparison.Ordinal));
        }

        private bool ObjectiveIsBeingTaken(string objectiveId)
        {
            G45ObjectiveDto objective = Objective(objectiveId);
            return objective != null && (objective.contested
                || objective.captureProgress > 0.02f || objective.owner == "BLUE");
        }

        private bool HasNorthWestTaskSeparation()
        {
            if (bridge.Snapshot == null || bridge.Snapshot.rally == null
                || bridge.Snapshot.rally.squadTasks == null) return false;
            string[] objectives = bridge.Snapshot.rally.squadTasks
                .Where(task => task != null && !string.IsNullOrEmpty(task.objectiveId))
                .Select(task => task.objectiveId)
                .Distinct()
                .ToArray();
            return objectives.Contains("BARRACKS") && objectives.Contains("GRANARY");
        }

        private bool RallyRedirectedToWorkshop()
        {
            return bridge.Snapshot != null && bridge.Snapshot.rally != null
                && bridge.Snapshot.rally.remaining == 0
                && bridge.Snapshot.rally.squadTasks != null
                && bridge.Snapshot.rally.squadTasks.Any(task => task != null
                    && task.objectiveId == "WORKSHOP");
        }

        private int BlueAliveUnitCount()
        {
            return bridge.Snapshot != null && bridge.Snapshot.units != null
                ? bridge.Snapshot.units.Count(unit => unit != null && unit.alive
                    && unit.faction == "BLUE")
                : 0;
        }

        private int RemainingRosterCount()
        {
            return bridge.Snapshot != null && bridge.Snapshot.remainingDeploymentRoster != null
                ? bridge.Snapshot.remainingDeploymentRoster.Length
                : -1;
        }

        private float CommandPointsCurrent()
        {
            return bridge.Snapshot != null && bridge.Snapshot.commandPoints != null
                ? bridge.Snapshot.commandPoints.current
                : -1f;
        }

        private G45ObjectiveDto Objective(string objectiveId)
        {
            G45ObjectiveDto[] values = bridge != null && bridge.Snapshot != null
                && bridge.Snapshot.objectives != null
                ? bridge.Snapshot.objectives
                : Array.Empty<G45ObjectiveDto>();
            return values.FirstOrDefault(item => item != null && item.objectiveId == objectiveId);
        }

        private G45DeploymentZoneDto ActiveZone(string rallyId)
        {
            G45DeploymentZoneDto[] values = bridge != null && bridge.Snapshot != null
                && bridge.Snapshot.activeDeploymentZones != null
                ? bridge.Snapshot.activeDeploymentZones
                : Array.Empty<G45DeploymentZoneDto>();
            return values.FirstOrDefault(item => item != null && item.rallyId == rallyId);
        }

        private bool TryFindOpenDeploymentOffset(
            G45DeploymentZoneDto zone,
            string role,
            out Vector2 offset)
        {
            IEnumerable<G45UnitDto> units = (bridge.Snapshot.units ?? Array.Empty<G45UnitDto>())
                .Concat(bridge.Snapshot.visibleEnemyUnits ?? Array.Empty<G45UnitDto>())
                .Where(item => item != null && item.alive && item.position2D != null)
                .GroupBy(item => string.IsNullOrEmpty(item.squadId) ? item.unitId : item.squadId)
                .Select(group => group.First());
            float radius = RoleRadius(role);
            foreach (Vector2 candidateOffset in DeploymentOffsets)
            {
                if (candidateOffset.magnitude > zone.radius) continue;
                Vector2 candidate = new Vector2(
                    zone.center.x + candidateOffset.x,
                    zone.center.y + candidateOffset.y);
                bool occupied = units.Any(item => Vector2.Distance(
                    candidate,
                    new Vector2(item.position2D.x, item.position2D.y))
                    < radius + RoleRadius(item.role) + 12f);
                if (occupied) continue;
                offset = candidateOffset;
                return true;
            }
            offset = default;
            return false;
        }

        private void FocusGameplay(float gameX, float gameY, float orthographicSize)
        {
            cameraController.FocusWorldForEvidence(
                coordinates.GameplayToWorld(gameX, gameY),
                orthographicSize);
        }

        private void FocusObjective(string objectiveId, float orthographicSize)
        {
            G45ObjectiveDto objective = Objective(objectiveId);
            if (objective != null && objective.position2D != null)
                FocusGameplay(objective.position2D.x, objective.position2D.y, orthographicSize);
        }

        private void FocusFirstBlueUnit(float orthographicSize)
        {
            G45UnitDto unit = bridge.Snapshot != null && bridge.Snapshot.units != null
                ? bridge.Snapshot.units.FirstOrDefault(item => item != null && item.alive
                    && item.faction == "BLUE" && item.position2D != null)
                : null;
            if (unit != null) FocusGameplay(unit.position2D.x, unit.position2D.y, orthographicSize);
        }

        private PathRecord BeginPath(string pathId, string intendedFlow)
        {
            var path = new PathRecord
            {
                pathId = pathId,
                intendedFlow = intendedFlow,
                startedAt = DateTime.Now.ToString("O"),
                matchId = bridge.Snapshot != null ? bridge.Snapshot.matchId : "NOT_AVAILABLE"
            };
            document.paths.Add(path);
            SaveDocument();
            return path;
        }

        private void CloseCurrentPathFromSnapshot()
        {
            if (currentPath == null) return;
            currentPath.completedAt = DateTime.Now.ToString("O");
            currentPath.resultReason = bridge.Snapshot != null && bridge.Snapshot.result != null
                ? bridge.Snapshot.result.reason
                : "NOT_REACHED";
            // Paths A/B prove that the objective chain can reach CORE_SUCCESS.
            // Path C proves the separate product requirement that a real Rally
            // redirect can continue to an authoritative end-of-match result;
            // that result may legitimately be either success or timer expiry.
            bool acceptedResult = currentPath.resultReason == "CORE_SUCCESS"
                || (currentPath.pathId == "PATH_C" && currentPath.resultReason == "TIMEOUT");
            currentPath.passed = currentPath.errors.Count == 0 && acceptedResult;
            currentPath.status = currentPath.passed ? "PASS" : "FAIL";
            SaveDocument();
        }

        private void FinalizeInterruptedPath()
        {
            if (currentPath == null || currentPath.status != "RUNNING") return;
            currentPath.completedAt = DateTime.Now.ToString("O");
            currentPath.resultReason = bridge != null && bridge.Snapshot != null
                && bridge.Snapshot.result != null
                ? bridge.Snapshot.result.reason
                : "NOT_REACHED";
            if (currentPath.errors.Count == 0)
                currentPath.errors.Add("Path ended before an authoritative result was recorded.");
            currentPath.passed = false;
            currentPath.status = "FAIL";
            SaveDocument();
        }

        private bool PathCanContinue()
        {
            return currentPath != null && currentPath.errors.Count == 0
                && document.fatalErrors.Count == 0;
        }

        private void AddPathError(string message)
        {
            if (currentPath != null && !currentPath.errors.Contains(message))
                currentPath.errors.Add(message);
            Debug.LogError("[NO328_ACCEPTANCE] " + message);
            SaveDocument();
        }

        private void FailFatal(string message)
        {
            if (!document.fatalErrors.Contains(message)) document.fatalErrors.Add(message);
            Debug.LogError("[NO328_ACCEPTANCE_FATAL] " + message);
            SaveDocument();
        }

        private void AddMilestone(string message)
        {
            string line = DateTime.Now.ToString("O") + " · " + message;
            document.milestones.Add(line);
            if (currentPath != null) currentPath.milestones.Add(line);
            Debug.Log("[NO328_ACCEPTANCE] " + line);
        }

        private string SnapshotSuffix()
        {
            G45GameplaySnapshotDto snapshot = bridge != null ? bridge.Snapshot : null;
            return snapshot == null
                ? " · snapshot=NOT_AVAILABLE"
                : " · match=" + snapshot.matchId + " · tick=" + snapshot.tick
                    + " · phase=" + snapshot.halfPhase;
        }

        private void SaveDocument()
        {
            if (evidence == null || string.IsNullOrEmpty(evidence.EvidenceDirectory)) return;
            try
            {
                Directory.CreateDirectory(evidence.EvidenceDirectory);
                string path = Path.Combine(
                    evidence.EvidenceDirectory,
                    "NO328_ARTIFICIAL_UI_ACCEPTANCE.json");
                File.WriteAllText(path, JsonUtility.ToJson(document, true));
            }
            catch (Exception exception)
            {
                Debug.LogError("Unable to write NO328 acceptance document: " + exception.Message);
            }
        }

        private void FinishAndExit()
        {
            if (runFinished) return;
            runFinished = true;
            if (!document.completed)
            {
                document.completedAt = DateTime.Now.ToString("O");
                document.overallPass = false;
            }
            SaveDocument();
#if UNITY_EDITOR
            UnityEditor.EditorApplication.isPlaying = false;
#else
            Application.Quit(document.overallPass ? 0 : 2);
#endif
        }

        private static bool TryReadPngDimensions(string path, out int width, out int height)
        {
            width = 0;
            height = 0;
            try
            {
                byte[] header = new byte[24];
                using (FileStream stream = File.OpenRead(path))
                {
                    if (stream.Read(header, 0, header.Length) != header.Length) return false;
                }
                if (header[0] != 0x89 || header[1] != 0x50 || header[2] != 0x4e
                    || header[3] != 0x47) return false;
                width = ReadBigEndianInt32(header, 16);
                height = ReadBigEndianInt32(header, 20);
                return width > 0 && height > 0;
            }
            catch
            {
                return false;
            }
        }

        private static int ReadBigEndianInt32(byte[] value, int offset)
        {
            return (value[offset] << 24) | (value[offset + 1] << 16)
                | (value[offset + 2] << 8) | value[offset + 3];
        }

        private static float RoleRadius(string role)
        {
            switch (role)
            {
                case "archer": return 11f;
                case "shield": return 13f;
                case "infantry":
                case "spearman": return 12f;
                default: return 13f;
            }
        }

        private static string ChineseRole(string role)
        {
            switch (role)
            {
                case "infantry": return "步兵";
                case "spearman": return "长枪兵";
                case "archer": return "弓兵";
                case "shield": return "盾兵";
                default: return role;
            }
        }
    }
}
