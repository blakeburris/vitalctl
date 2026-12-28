import QtQuick
import QtQuick.Layouts
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import qs.Ui as Ui

Item {
  id: root
  property var bar: null
  property var anchorItem: null
  property var hostWidget: null
  property bool busy: false
  property string actionError: ""
  property int previewLevel: 0
  property bool sliderActive: false

  readonly property bool opened: hostWidget ? hostWidget.popupOpen === true : false
  readonly property bool powered: hostWidget ? hostWidget.powered === true : false
  readonly property int currentLevel: hostWidget ? hostWidget.level : 0
  readonly property int displayLevel: sliderActive ? previewLevel : currentLevel
  readonly property string activeSide: hostWidget ? hostWidget.side : "solo"
  readonly property bool schedulePaused: hostWidget ? hostWidget.schedulePaused === true : false
  readonly property bool isStale: hostWidget ? hostWidget.statusStale === true : false
  readonly property string statusErr: hostWidget ? hostWidget.statusError : ""
  readonly property var activePoint: hostWidget ? hostWidget.activePoint : null
  readonly property var nextPoint: hostWidget ? hostWidget.nextPoint : null
  readonly property var whoop: hostWidget ? hostWidget.whoopGlance : null
  readonly property var checklist: hostWidget ? hostWidget.checklistGlance : null

  readonly property color thermalAccent: {
    if (statusErr !== "" || isStale) return "#fb7185"
    if (!powered && !sliderActive) return Commons.Color.popups.text
    if (displayLevel <= -8) return "#22d3ee"
    if (displayLevel >= 8) return "#fb7185"
    return "#818cf8"
  }

  readonly property string baseUrl: {
    if (hostWidget && hostWidget.baseUrl) return hostWidget.baseUrl
    var host = Quickshell.env("VITALCTL_HOST") || "127.0.0.1"
    if (host === "0.0.0.0") host = "127.0.0.1"
    var port = Quickshell.env("VITALCTL_PORT") || "4789"
    return "http://" + host + ":" + port
  }

  Commons.Translations {
    id: strings
    directory: Qt.resolvedUrl("i18n")
  }

  function formatLevel(lvl) {
    var rounded = Math.round(Number(lvl) || 0)
    return (rounded > 0 ? "+" : "") + rounded
  }

  function levelToF(lvl) {
    var clamped = Math.max(-100, Math.min(100, Number(lvl) || 0))
    return (82.5 + (clamped / 100.0) * 27.5).toFixed(1)
  }

  function statusBadgeText() {
    if (statusErr !== "") return strings.t("stateOffline")
    if (isStale) return strings.t("stateStale")
    if (!powered) return strings.t("stateOff")
    if (displayLevel <= -8) return strings.t("stateCooling")
    if (displayLevel >= 8) return strings.t("stateHeating")
    return strings.t("stateOn")
  }

  function post(path, body) {
    if (root.busy) return
    root.busy = true
    root.actionError = ""
    var xhr = new XMLHttpRequest()
    xhr.open("POST", root.baseUrl + path)
    xhr.setRequestHeader("Content-Type", "application/json")
    xhr.onreadystatechange = function() {
      if (xhr.readyState !== XMLHttpRequest.DONE) return
      root.busy = false
      if (xhr.status < 200 || xhr.status >= 300) {
        root.actionError = xhr.status === 0
          ? strings.t("daemonOffline")
          : strings.t("requestError").arg(xhr.status)
      }
      if (root.hostWidget) root.hostWidget.reloadStatus()
    }
    xhr.send(JSON.stringify(body || {}))
  }

  Ui.PopupCard {
    id: popup
    anchorItem: root.anchorItem
    bar: root.bar
    owner: root.hostWidget || root
    open: root.opened
    contentWidth: popup.fittedContentWidth(Style.space(320))
    contentHeight: popup.fittedContentHeight(column.implicitHeight)

    Column {
      id: column
      width: parent.width
      spacing: Style.space(10)

      // Header: brand + status badge
      RowLayout {
        width: parent.width
        spacing: Style.space(8)

        Image {
          width: 20
          height: 20
          source: Qt.resolvedUrl("icon.svg")
          sourceSize.width: 64
          sourceSize.height: 64
          fillMode: Image.PreserveAspectFit
        }

        Text {
          Layout.fillWidth: true
          textFormat: Text.PlainText
          text: strings.t("title")
          color: Commons.Color.popups.text
          font.family: Style.font.family
          font.pixelSize: Style.font.subtitle
          font.bold: true
          elide: Text.ElideRight
        }

        Rectangle {
          radius: Style.cornerRadius > 0 ? Style.cornerRadius : Style.space(10)
          color: Util.alpha(root.thermalAccent, 0.16)
          border.width: 1
          border.color: Util.alpha(root.thermalAccent, 0.45)
          implicitWidth: badgeText.implicitWidth + Style.space(14)
          implicitHeight: badgeText.implicitHeight + Style.space(6)

          Text {
            id: badgeText
            anchors.centerIn: parent
            textFormat: Text.PlainText
            text: root.statusBadgeText()
            color: root.thermalAccent
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            font.bold: true
          }
        }
      }

      // Disconnected / stale warning banner
      Rectangle {
        visible: root.statusErr !== "" || root.isStale || root.actionError !== ""
        width: parent.width
        radius: Style.cornerRadius > 0 ? Style.cornerRadius : Style.space(8)
        color: Util.alpha("#fb7185", 0.14)
        border.width: 1
        border.color: Util.alpha("#fb7185", 0.42)
        implicitHeight: warnLabel.implicitHeight + Style.space(12)

        Text {
          id: warnLabel
          anchors.fill: parent
          anchors.margins: Style.space(6)
          textFormat: Text.PlainText
          text: root.actionError !== ""
            ? root.actionError
            : (root.statusErr !== "" ? strings.t("warningError").arg(root.statusErr) : strings.t("warningStale"))
          color: "#fecdd3"
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
          wrapMode: Text.WordWrap
        }
      }

      // Hero thermal card
      Rectangle {
        width: parent.width
        radius: Style.cornerRadius > 0 ? Style.cornerRadius : Style.space(10)
        color: Util.alpha(Commons.Color.popups.text, 0.04)
        border.width: 1
        border.color: root.powered ? Util.alpha(root.thermalAccent, 0.35) : Util.alpha(Commons.Color.popups.text, 0.1)
        implicitHeight: heroCol.implicitHeight + Style.space(20)

        Column {
          id: heroCol
          anchors.left: parent.left
          anchors.right: parent.right
          anchors.top: parent.top
          anchors.margins: Style.space(10)
          spacing: Style.space(6)

          Text {
            textFormat: Text.PlainText
            text: root.powered ? strings.t("targetKicker") : strings.t("standbyKicker")
            color: Util.alpha(Commons.Color.popups.text, 0.65)
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            font.bold: true
          }

          Text {
            textFormat: Text.PlainText
            text: root.formatLevel(root.displayLevel) + " · " + root.levelToF(root.displayLevel) + "°F"
            color: root.powered || root.sliderActive ? Commons.Color.popups.text : Util.alpha(Commons.Color.popups.text, 0.65)
            font.family: Style.font.family
            font.pixelSize: Style.font.title
            font.bold: true
          }

          Ui.PanelSlider {
            width: parent.width
            bar: root.bar
            minimum: -100
            maximum: 100
            step: 2
            integer: true
            tickCount: 5
            value: root.currentLevel
            fillColor: root.thermalAccent
            knobColor: Commons.Color.popups.text
            enabled: !root.busy
            onMoved: function(val) {
              root.sliderActive = true
              root.previewLevel = Math.round(val)
            }
            onReleased: function(val) {
              root.sliderActive = false
              var next = Math.max(-100, Math.min(100, Math.round(val)))
              root.post("/api/pod/temp", { level: next, side: root.activeSide })
            }
          }

          RowLayout {
            width: parent.width
            spacing: Style.space(6)

            Ui.Button {
              Layout.fillWidth: true
              bordered: true
              text: "-2"
              enabled: !root.busy
              onClicked: root.post("/api/pod/nudge", { delta: -2 })
            }
            Ui.Button {
              Layout.fillWidth: true
              bordered: true
              text: "+2"
              enabled: !root.busy
              onClicked: root.post("/api/pod/nudge", { delta: 2 })
            }
            Ui.Button {
              Layout.fillWidth: true
              bordered: true
              active: root.powered
              text: root.powered ? strings.t("powerOff") : strings.t("powerOn")
              enabled: !root.busy
              onClicked: root.post(root.powered ? "/api/pod/off" : "/api/pod/on", { side: root.activeSide })
            }
          }
        }
      }

      // Side switcher: Left | Right | Solo
      RowLayout {
        width: parent.width
        spacing: Style.space(6)

        Ui.Button {
          Layout.fillWidth: true
          bordered: true
          selected: root.activeSide === "left"
          text: strings.t("sideLeft")
          enabled: !root.busy
          onClicked: root.post("/api/pod/side", { side: "left" })
        }
        Ui.Button {
          Layout.fillWidth: true
          bordered: true
          selected: root.activeSide === "right"
          text: strings.t("sideRight")
          enabled: !root.busy
          onClicked: root.post("/api/pod/side", { side: "right" })
        }
        Ui.Button {
          Layout.fillWidth: true
          bordered: true
          selected: root.activeSide === "solo"
          text: strings.t("sideSolo")
          enabled: !root.busy
          onClicked: root.post("/api/pod/side", { side: "solo" })
        }
      }

      // Active curve & next stage preview
      RowLayout {
        width: parent.width
        spacing: Style.space(8)

        Text {
          Layout.fillWidth: true
          textFormat: Text.PlainText
          text: {
            if (root.schedulePaused) return strings.t("schedulePaused")
            if (root.nextPoint) {
              return root.nextPoint.label
                ? strings.t("scheduleNextNamed").arg(root.nextPoint.time).arg(root.formatLevel(root.nextPoint.level)).arg(root.nextPoint.label)
                : strings.t("scheduleNext").arg(root.nextPoint.time).arg(root.formatLevel(root.nextPoint.level))
            }
            return strings.t("scheduleStandby")
          }
          color: root.schedulePaused ? "#f59e0b" : Util.alpha(Commons.Color.popups.text, 0.78)
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
          elide: Text.ElideRight
        }

        Ui.Button {
          bordered: true
          text: root.schedulePaused ? strings.t("resumeSchedule") : strings.t("pauseSchedule")
          enabled: !root.busy
          onClicked: root.post(root.schedulePaused ? "/api/schedule/resume" : "/api/schedule/pause", {})
        }
      }

      // Morning / evening glance strip: WHOOP + Tonight's remaining checklist
      Rectangle {
        visible: root.whoop !== null || (root.checklist !== null && root.checklist.total > 0)
        width: parent.width
        radius: Style.cornerRadius > 0 ? Style.cornerRadius : Style.space(8)
        color: Util.alpha(Commons.Color.popups.text, 0.03)
        border.width: 1
        border.color: Util.alpha(Commons.Color.popups.text, 0.09)
        implicitHeight: glanceCol.implicitHeight + Style.space(16)

        Column {
          id: glanceCol
          anchors.left: parent.left
          anchors.right: parent.right
          anchors.top: parent.top
          anchors.margins: Style.space(8)
          spacing: Style.space(6)

          Text {
            visible: root.whoop !== null && (root.whoop.recovery !== null || root.whoop.hrv !== null)
            width: parent.width
            textFormat: Text.PlainText
            text: {
              if (!root.whoop) return ""
              if (root.whoop.recovery !== null && root.whoop.hrv !== null) {
                return strings.t("whoopGlance")
                  .arg(Commons.I18n.formatNumber(root.whoop.recovery, 0))
                  .arg(Commons.I18n.formatNumber(root.whoop.hrv, 0))
              }
              if (root.whoop.recovery !== null) {
                return strings.t("whoopRecoveryOnly").arg(Commons.I18n.formatNumber(root.whoop.recovery, 0))
              }
              return strings.t("whoopHrvOnly").arg(Commons.I18n.formatNumber(root.whoop.hrv, 0))
            }
            color: "#34d399"
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            font.bold: true
            elide: Text.ElideRight
          }

          Text {
            visible: root.checklist !== null && root.checklist.total > 0
            width: parent.width
            textFormat: Text.PlainText
            text: {
              if (!root.checklist) return ""
              var leftCount = Math.max(0, root.checklist.total - root.checklist.completed)
              if (leftCount === 0) {
                return strings.t("checklistAllDone")
                  .arg(Commons.I18n.formatNumber(root.checklist.completed, 0))
                  .arg(Commons.I18n.formatNumber(root.checklist.total, 0))
              }
              return strings.tn("checklistHeader", leftCount).arg(Commons.I18n.formatNumber(leftCount, 0))
            }
            color: Util.alpha(Commons.Color.popups.text, 0.72)
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
          }

          Repeater {
            model: root.checklist && Array.isArray(root.checklist.remaining)
              ? root.checklist.remaining.slice(0, 4)
              : []

            Ui.Button {
              required property var modelData
              width: glanceCol.width
              leftAlign: true
              text: "☐ " + String(modelData.name || "")
              enabled: !root.busy
              onClicked: root.post("/api/checklist/complete", {
                id: modelData.id,
                date: root.checklist ? root.checklist.date : "",
                completed: true
              })
            }
          }
        }
      }

      // Footer action
      Ui.Button {
        width: parent.width
        bordered: true
        text: strings.t("openDashboard")
        onClicked: Qt.openUrlExternally(root.baseUrl + "/vitalctl")
      }
    }
  }
}
