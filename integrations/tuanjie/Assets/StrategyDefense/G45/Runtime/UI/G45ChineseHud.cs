using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;

namespace StrategyDefense.G45
{
    public sealed class G45ChineseHud : MonoBehaviour
    {
        public Action OnStartAttack;
        public Action OnChangeDirection;
        public Action<string> OnRoleSelected;
        public Action OnBeginRally;
        public Action OnCancel;
        public Action OnRestart;
        public Action OnReturnHome;
        public Action OnOverview;
        [Tooltip("Bundled CJK font used on Mini Game platforms where Windows fonts do not exist.")]
        public Font chineseFontAsset;

        private readonly Dictionary<string, Button> roleButtons = new Dictionary<string, Button>();
        private readonly Dictionary<string, Text> roleCounts = new Dictionary<string, Text>();
        private Font chineseFont;
        private Canvas canvas;
        private Text phaseText;
        private Text timerText;
        private Text reserveText;
        private Text statusText;
        private Text directionText;
        private Text resultTitle;
        private Text resultSummary;
        private Text rallyText;
        private GameObject preparationPanel;
        private GameObject helpPanel;
        private GameObject morePanel;
        private GameObject resultPanel;
        private Button cancelButton;
        private Button rallyButton;
        private Text overviewButtonText;
        private bool overviewMode;
        private G45GameplaySnapshotDto previous;

        private static readonly string[] RoleOrder = { "infantry", "spearman", "archer", "shield" };

        private void Awake()
        {
            Build();
        }

        public void ApplySnapshot(G45GameplaySnapshotDto snapshot, bool connected, string connectionMessage)
        {
            if (snapshot == null)
            {
                statusText.text = connected ? "正在读取战斗状态……" : connectionMessage;
                return;
            }
            previous = snapshot;
            phaseText.text = "占领指挥所 · " + PhaseName(snapshot.halfPhase);
            float time = snapshot.halfPhase == "PREPARATION"
                ? Mathf.Max(0f, snapshot.combatTimer != null ? snapshot.combatTimer.remainingSeconds : 15f)
                : Mathf.Max(0f, snapshot.combatTimer != null ? snapshot.combatTimer.remainingSeconds : 0f);
            timerText.text = FormatTime(time);
            preparationPanel.SetActive(snapshot.halfPhase == "PREPARATION");
            resultPanel.SetActive(snapshot.halfPhase == "RESULT");
            directionText.text = DirectionPair(snapshot.rallyConfiguration);

            int reserve = snapshot.remainingDeploymentRoster != null ? snapshot.remainingDeploymentRoster.Length : 0;
            reserveText.text = "待出战：" + reserve + " 队";
            string selectedRole = snapshot.deployment != null ? snapshot.deployment.selectedRole : string.Empty;
            G45RoleAvailabilityDto[] availability = snapshot.deployment != null
                ? snapshot.deployment.roleAvailability
                : Array.Empty<G45RoleAvailabilityDto>();
            foreach (string role in RoleOrder)
            {
                G45RoleAvailabilityDto entry = availability != null
                    ? availability.FirstOrDefault(item => item != null && item.role == role)
                    : null;
                int remaining = entry != null ? entry.remaining : 0;
                Button button = roleButtons[role];
                button.interactable = snapshot.halfPhase == "COMBAT" && remaining > 0;
                ColorBlock colors = button.colors;
                colors.normalColor = selectedRole == role
                    ? new Color(0.14f, 0.58f, 0.88f, 0.98f)
                    : new Color(0.08f, 0.16f, 0.23f, 0.96f);
                colors.selectedColor = colors.normalColor;
                button.colors = colors;
                roleCounts[role].text = remaining > 0 ? "剩余" + remaining + "队" : "已全部出战";
            }

            int rallyRemaining = snapshot.rally != null ? snapshot.rally.remaining : 0;
            // Keep the action and remaining count as two deliberate, readable
            // lines at the 1280x720 safe-area width. The longer copy wrapped the
            // final “次” onto a third orphan line in the real Windows Player.
            rallyText.text = "集结\n剩余 " + rallyRemaining + " 次";
            rallyButton.interactable = snapshot.halfPhase == "COMBAT" && rallyRemaining > 0;
            bool interactionActive = snapshot.deployment != null && !string.IsNullOrEmpty(snapshot.deployment.mode)
                && snapshot.deployment.mode != "NONE";
            cancelButton.gameObject.SetActive(interactionActive || !string.IsNullOrEmpty(selectedRole));
            if (!string.IsNullOrEmpty(selectedRole))
            {
                statusText.text = "已选择" + RoleName(selectedRole) + "，点击高亮出兵区。";
            }
            else if (snapshot.deployment != null && snapshot.deployment.mode == "RALLY_TARGET")
            {
                statusText.text = "请选择兵营、工坊、粮仓或指挥所。";
            }
            else if (snapshot.halfPhase == "COMBAT")
            {
                statusText.text = "选择兵种，再点击高亮区域出兵。";
            }

            if (snapshot.result != null)
            {
                resultTitle.text = snapshot.result.reason == "CORE_SUCCESS" ? "进攻成功" : "时间结束";
                int controlled = snapshot.objectives != null
                    ? snapshot.objectives.Count(item => item != null && item.owner == "BLUE")
                    : 0;
                resultSummary.text = "本次得分  " + snapshot.result.attackerScore +
                                     "\n战斗用时  " + FormatTime(snapshot.result.elapsedCombatTime) +
                                     "\n已控制目标  " + controlled + "/4" +
                                     "\n我方损失  " + snapshot.result.attackerLosses;
            }
        }

        public void ShowMessage(string message)
        {
            if (statusText != null && !string.IsNullOrEmpty(message)) statusText.text = message;
        }

        private void Build()
        {
            chineseFont = CreateChineseFont();
            EnsureEventSystem();
            GameObject canvasObject = new GameObject("G45 Chinese Player HUD", typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster));
            canvasObject.transform.SetParent(transform, false);
            canvas = canvasObject.GetComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            canvas.sortingOrder = 40;
            CanvasScaler scaler = canvasObject.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1280f, 720f);
            scaler.matchWidthOrHeight = 0.5f;

            GameObject top = Panel("Top Bar", canvas.transform, new Color(0.025f, 0.075f, 0.12f, 0.91f));
            Anchor(top.GetComponent<RectTransform>(), 0f, 1f, 1f, 1f, 0f, -84f, 0f, 0f);
            Text left = Label("我方进攻", top.transform, 29, TextAnchor.MiddleLeft, new Color(0.63f, 0.88f, 1f));
            Anchor(left.rectTransform, 0f, 0f, 0.3f, 1f, 34f, 0f, 0f, 0f);
            Text right = Label("敌方防守", top.transform, 29, TextAnchor.MiddleRight, new Color(1f, 0.67f, 0.65f));
            Anchor(right.rectTransform, 0.69f, 0f, 0.82f, 1f, 0f, 0f, -8f, 0f);
            phaseText = Label("占领指挥所 · 战前准备", top.transform, 20, TextAnchor.MiddleCenter, Color.white);
            Anchor(phaseText.rectTransform, 0.32f, 0.45f, 0.68f, 1f, 0f, 0f, 0f, -4f);
            timerText = Label("00:15", top.transform, 35, TextAnchor.MiddleCenter, Color.white);
            timerText.fontStyle = FontStyle.Bold;
            Anchor(timerText.rectTransform, 0.38f, 0f, 0.62f, 0.58f, 0f, 0f, 0f, 2f);

            Button home = UiButton("回到村庄", top.transform, 14, ReturnHomeFromUi);
            Anchor(home.GetComponent<RectTransform>(), 0.83f, 0.16f, 0.905f, 0.84f, 0f, 0f, 0f, 0f);
            Button overview = UiButton("地图总览", top.transform, 14, ToggleOverviewView);
            overviewButtonText = overview.GetComponentInChildren<Text>();
            Anchor(overview.GetComponent<RectTransform>(), 0.91f, 0.16f, 0.99f, 0.84f, 0f, 0f, 0f, 0f);

            GameObject bottom = Panel("Bottom Bar", canvas.transform, new Color(0.025f, 0.065f, 0.10f, 0.94f));
            Anchor(bottom.GetComponent<RectTransform>(), 0f, 0f, 1f, 0f, 0f, 0f, 0f, 166f);
            Text deployTitle = Label("出战部队", bottom.transform, 23, TextAnchor.MiddleLeft, Color.white);
            deployTitle.fontStyle = FontStyle.Bold;
            Anchor(deployTitle.rectTransform, 0f, 0.72f, 0.18f, 1f, 25f, 0f, 0f, 0f);
            reserveText = Label("待出战：6 队", bottom.transform, 17, TextAnchor.MiddleLeft, new Color(0.55f, 0.83f, 1f));
            Anchor(reserveText.rectTransform, 0.13f, 0.72f, 0.29f, 1f, 0f, 0f, 0f, 0f);

            for (int index = 0; index < RoleOrder.Length; index++)
            {
                string role = RoleOrder[index];
                Button card = UiButton(RoleName(role), bottom.transform, 20, () => OnRoleSelected?.Invoke(role));
                Anchor(card.GetComponent<RectTransform>(), 0f, 0f, 0f, 0f,
                    24f + index * 142f, 14f, 152f + index * 142f, 116f);
                Text title = card.GetComponentInChildren<Text>();
                title.alignment = TextAnchor.UpperCenter;
                title.rectTransform.offsetMin = new Vector2(4f, 28f);
                title.rectTransform.offsetMax = new Vector2(-4f, -8f);
                Text count = Label("剩余1队", card.transform, 15, TextAnchor.LowerCenter, new Color(0.50f, 0.84f, 1f));
                Anchor(count.rectTransform, 0f, 0f, 1f, 0f, 4f, 6f, -4f, 35f);
                roleButtons[role] = card;
                roleCounts[role] = count;
            }

            statusText = Label("连接战斗核心……", bottom.transform, 17, TextAnchor.MiddleLeft, new Color(0.88f, 0.92f, 0.95f));
            Anchor(statusText.rectTransform, 0f, 0f, 0f, 0f, 612f, 23f, 916f, 120f);

            rallyButton = UiButton("集结", bottom.transform, 20, () => OnBeginRally?.Invoke());
            Anchor(rallyButton.GetComponent<RectTransform>(), 0f, 0f, 0f, 0f, 940f, 21f, 1080f, 124f);
            rallyText = rallyButton.GetComponentInChildren<Text>();
            rallyText.text = "集结\n剩余 1 次";

            cancelButton = UiButton("取消", bottom.transform, 18, () => OnCancel?.Invoke());
            Anchor(cancelButton.GetComponent<RectTransform>(), 0f, 0f, 0f, 0f, 1092f, 21f, 1170f, 72f);
            cancelButton.gameObject.SetActive(false);
            Button more = UiButton("更多", bottom.transform, 18, ToggleMore);
            Anchor(more.GetComponent<RectTransform>(), 0f, 0f, 0f, 0f, 1092f, 77f, 1254f, 128f);

            morePanel = Panel("More Panel", canvas.transform, new Color(0.035f, 0.10f, 0.15f, 0.97f));
            Anchor(morePanel.GetComponent<RectTransform>(), 1f, 0f, 1f, 0f, -242f, 174f, -24f, 330f);
            Button help = UiButton("玩法说明", morePanel.transform, 18, () => { morePanel.SetActive(false); helpPanel.SetActive(true); });
            Anchor(help.GetComponent<RectTransform>(), 0f, 0f, 1f, 0f, 12f, 86f, -12f, 142f);
            Button restart = UiButton("重新开始", morePanel.transform, 18, () => { morePanel.SetActive(false); OnRestart?.Invoke(); });
            Anchor(restart.GetComponent<RectTransform>(), 0f, 0f, 1f, 0f, 12f, 18f, -12f, 74f);
            morePanel.SetActive(false);

            preparationPanel = Modal("Preparation Panel", 455f, 265f);
            Text prepTitle = Label("村落攻防", preparationPanel.transform, 33, TextAnchor.MiddleCenter, Color.white);
            prepTitle.fontStyle = FontStyle.Bold;
            Anchor(prepTitle.rectTransform, 0f, 1f, 1f, 1f, 20f, -70f, -20f, -15f);
            Text prepObjective = Label("占领村庄中央的指挥所。", preparationPanel.transform, 20, TextAnchor.MiddleCenter, new Color(0.84f, 0.91f, 0.95f));
            Anchor(prepObjective.rectTransform, 0f, 1f, 1f, 1f, 20f, -110f, -20f, -69f);
            directionText = Label("北侧 + 西侧", preparationPanel.transform, 22, TextAnchor.MiddleCenter, new Color(0.50f, 0.84f, 1f));
            Anchor(directionText.rectTransform, 0f, 1f, 1f, 1f, 20f, -151f, -20f, -108f);
            Button start = UiButton("开始进攻", preparationPanel.transform, 20, () => OnStartAttack?.Invoke());
            Anchor(start.GetComponent<RectTransform>(), 0f, 0f, 0f, 0f, 25f, 22f, 180f, 76f);
            Button change = UiButton("更换方向", preparationPanel.transform, 18, () => OnChangeDirection?.Invoke());
            Anchor(change.GetComponent<RectTransform>(), 0f, 0f, 0f, 0f, 190f, 22f, 320f, 76f);
            Button prepHelp = UiButton("玩法说明", preparationPanel.transform, 18, () => helpPanel.SetActive(true));
            Anchor(prepHelp.GetComponent<RectTransform>(), 0f, 0f, 0f, 0f, 330f, 22f, 430f, 76f);

            helpPanel = Modal("Help Panel", 520f, 300f);
            Text helpTitle = Label("玩法说明", helpPanel.transform, 30, TextAnchor.MiddleCenter, Color.white);
            helpTitle.fontStyle = FontStyle.Bold;
            Anchor(helpTitle.rectTransform, 0f, 1f, 1f, 1f, 20f, -65f, -20f, -12f);
            Text helpCopy = Label("1. 选择兵种，点击高亮区域出兵。\n2. 部队会自动推进、交战和占领。\n3. 保留后备兵力，关键时刻使用集结。", helpPanel.transform, 20, TextAnchor.UpperLeft, new Color(0.88f, 0.93f, 0.96f));
            helpCopy.lineSpacing = 1.3f;
            Anchor(helpCopy.rectTransform, 0f, 0f, 1f, 1f, 36f, 74f, -36f, -78f);
            Button closeHelp = UiButton("知道了", helpPanel.transform, 19, () => helpPanel.SetActive(false));
            Anchor(closeHelp.GetComponent<RectTransform>(), 0.5f, 0f, 0.5f, 0f, -74f, 16f, 74f, 66f);
            helpPanel.SetActive(false);

            resultPanel = Modal("Result Panel", 460f, 330f);
            resultTitle = Label("进攻成功", resultPanel.transform, 35, TextAnchor.MiddleCenter, new Color(0.65f, 0.92f, 0.55f));
            resultTitle.fontStyle = FontStyle.Bold;
            Anchor(resultTitle.rectTransform, 0f, 1f, 1f, 1f, 20f, -76f, -20f, -16f);
            resultSummary = Label("本次得分\n战斗用时\n已控制目标\n我方损失", resultPanel.transform, 21, TextAnchor.MiddleLeft, Color.white);
            Anchor(resultSummary.rectTransform, 0f, 0f, 1f, 1f, 64f, 88f, -64f, -84f);
            Button again = UiButton("再来一局", resultPanel.transform, 19, () => OnRestart?.Invoke());
            Anchor(again.GetComponent<RectTransform>(), 0f, 0f, 0.5f, 0f, 28f, 20f, -6f, 74f);
            Button back = UiButton("返回准备", resultPanel.transform, 19, () => OnRestart?.Invoke());
            Anchor(back.GetComponent<RectTransform>(), 0.5f, 0f, 1f, 0f, 6f, 20f, -28f, 74f);
            resultPanel.SetActive(false);
        }

        private void ToggleMore()
        {
            morePanel.SetActive(!morePanel.activeSelf);
        }

        private void ReturnHomeFromUi()
        {
            overviewMode = false;
            if (overviewButtonText != null) overviewButtonText.text = "地图总览";
            OnReturnHome?.Invoke();
        }

        private void ToggleOverviewView()
        {
            overviewMode = !overviewMode;
            if (overviewButtonText != null) overviewButtonText.text = overviewMode ? "战斗视角" : "地图总览";
            if (overviewMode) OnOverview?.Invoke();
            else OnReturnHome?.Invoke();
        }

        private GameObject Modal(string name, float width, float height)
        {
            GameObject blocker = Panel(name, canvas.transform, new Color(0.018f, 0.055f, 0.08f, 0.96f));
            RectTransform rect = blocker.GetComponent<RectTransform>();
            rect.anchorMin = rect.anchorMax = new Vector2(0.5f, 0.5f);
            rect.pivot = new Vector2(0.5f, 0.5f);
            rect.sizeDelta = new Vector2(width, height);
            rect.anchoredPosition = new Vector2(0f, 25f);
            Outline outline = blocker.AddComponent<Outline>();
            outline.effectColor = new Color(0.2f, 0.58f, 0.78f, 0.8f);
            outline.effectDistance = new Vector2(2f, -2f);
            return blocker;
        }

        private GameObject Panel(string name, Transform parent, Color color)
        {
            GameObject item = new GameObject(name, typeof(RectTransform), typeof(Image));
            item.transform.SetParent(parent, false);
            item.GetComponent<Image>().color = color;
            return item;
        }

        private Text Label(string value, Transform parent, int size, TextAnchor anchor, Color color)
        {
            GameObject item = new GameObject("Text " + value, typeof(RectTransform), typeof(Text));
            item.transform.SetParent(parent, false);
            Text text = item.GetComponent<Text>();
            text.text = value;
            text.font = chineseFont;
            text.fontSize = size;
            text.alignment = anchor;
            text.color = color;
            text.raycastTarget = false;
            text.horizontalOverflow = HorizontalWrapMode.Wrap;
            text.verticalOverflow = VerticalWrapMode.Overflow;
            return text;
        }

        private Button UiButton(string value, Transform parent, int size, UnityEngine.Events.UnityAction action)
        {
            GameObject item = new GameObject("Button " + value, typeof(RectTransform), typeof(Image), typeof(Button));
            item.transform.SetParent(parent, false);
            Image image = item.GetComponent<Image>();
            image.color = new Color(0.08f, 0.16f, 0.23f, 0.96f);
            Button button = item.GetComponent<Button>();
            ColorBlock colors = button.colors;
            colors.normalColor = image.color;
            colors.highlightedColor = new Color(0.12f, 0.34f, 0.48f, 1f);
            colors.pressedColor = new Color(0.08f, 0.54f, 0.75f, 1f);
            colors.disabledColor = new Color(0.11f, 0.13f, 0.15f, 0.72f);
            button.colors = colors;
            button.onClick.AddListener(action);
            Outline outline = item.AddComponent<Outline>();
            outline.effectColor = new Color(0.26f, 0.62f, 0.82f, 0.55f);
            outline.effectDistance = new Vector2(1f, -1f);
            Text text = Label(value, item.transform, size, TextAnchor.MiddleCenter, Color.white);
            Anchor(text.rectTransform, 0f, 0f, 1f, 1f, 4f, 3f, -4f, -3f);
            return button;
        }

        private static void Anchor(RectTransform rect, float minX, float minY, float maxX, float maxY,
            float left, float bottom, float right, float top)
        {
            rect.anchorMin = new Vector2(minX, minY);
            rect.anchorMax = new Vector2(maxX, maxY);
            rect.offsetMin = new Vector2(left, bottom);
            rect.offsetMax = new Vector2(right, top);
        }

        private static void EnsureEventSystem()
        {
            if (EventSystem.current != null) return;
            GameObject item = new GameObject("EventSystem", typeof(EventSystem), typeof(StandaloneInputModule));
            DontDestroyOnLoad(item);
        }

        private Font CreateChineseFont()
        {
            if (chineseFontAsset != null) return chineseFontAsset;
            try
            {
                Font font = Font.CreateDynamicFontFromOSFont(
                    new[] { "Microsoft YaHei UI", "Microsoft YaHei", "SimHei", "Arial" }, 32);
                if (font != null) return font;
            }
            catch
            {
                // Platform fallback below.
            }
            return Resources.GetBuiltinResource<Font>("Arial.ttf");
        }

        private static string RoleName(string role)
        {
            switch (role)
            {
                case "infantry": return "步兵";
                case "spearman": return "长枪兵";
                case "archer": return "弓兵";
                case "shield": return "盾兵";
                default: return role ?? string.Empty;
            }
        }

        private static string PhaseName(string phase)
        {
            switch (phase)
            {
                case "PREPARATION": return "战前准备";
                case "COMBAT": return "战斗中";
                case "RESULT": return "本场结束";
                default: return "连接中";
            }
        }

        private static string DirectionPair(G45RallyConfigurationDto config)
        {
            if (config == null) return "北侧 + 西侧";
            return DirectionName(config.primaryRally) + " + " + DirectionName(config.secondaryRally);
        }

        private static string DirectionName(string rally)
        {
            switch (rally)
            {
                case "NORTH_RALLY": return "北侧";
                case "EAST_RALLY": return "东侧";
                case "SOUTH_RALLY": return "南侧";
                case "WEST_RALLY": return "西侧";
                default: return rally ?? string.Empty;
            }
        }

        private static string FormatTime(float seconds)
        {
            int value = Mathf.Max(0, Mathf.CeilToInt(seconds));
            return (value / 60).ToString("00") + ":" + (value % 60).ToString("00");
        }
    }
}
