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
  readonly property bool opened: hostWidget ? hostWidget.popupOpen === true : false
  readonly property string baseUrl: {
    var host = Quickshell.env("VITALCTL_HOST") || "127.0.0.1"
    if (host === "0.0.0.0") host = "127.0.0.1"
    var port = Quickshell.env("VITALCTL_PORT") || "4789"
    return "http://" + host + ":" + port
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
        root.actionError = xhr.status === 0 ? "vitalctl daemon offline" : ("Error " + xhr.status)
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
    contentWidth: popup.fittedContentWidth(Style.space(280))
    contentHeight: popup.fittedContentHeight(column.implicitHeight)

    Column {
      id: column
      width: parent.width
      spacing: Style.space(8)

      Row {
        spacing: Style.space(8)
        Image {
          width: 22
          height: 22
          source: Qt.resolvedUrl("icon.svg")
          sourceSize.width: 64
          sourceSize.height: 64
          fillMode: Image.PreserveAspectFit
          anchors.verticalCenter: parent.verticalCenter
        }
        Text {
          textFormat: Text.PlainText
          text: "vitalctl Pod"
          color: Commons.Color.popups.text
          font.family: Style.font.family
          font.pixelSize: Style.font.subtitle
          font.bold: true
          anchors.verticalCenter: parent.verticalCenter
        }
      }

      Text {
        textFormat: Text.PlainText
        text: "Side " + (root.hostWidget ? root.hostWidget.side : "solo")
        color: Commons.Color.popups.text
        font.family: Style.font.family
        font.pixelSize: Style.font.body
      }

      Text {
        textFormat: Text.PlainText
        text: root.hostWidget && root.hostWidget.powered
          ? ("Level " + (root.hostWidget.level > 0 ? "+" : "") + root.hostWidget.level)
          : "Power off"
        color: Commons.Color.popups.text
        font.family: Style.font.family
        font.pixelSize: Style.font.body
      }

      Text {
        visible: root.actionError !== ""
        textFormat: Text.PlainText
        text: root.actionError
        color: "#fb7185"
        font.family: Style.font.family
        font.pixelSize: Style.font.caption
        wrapMode: Text.WordWrap
        width: parent.width
      }

      Row {
        spacing: Style.space(8)
        Button {
          text: "-2"
          enabled: !root.busy
          onClicked: root.post("/api/pod/nudge", { delta: -2 })
        }
        Button {
          text: "+2"
          enabled: !root.busy
          onClicked: root.post("/api/pod/nudge", { delta: 2 })
        }
        Button {
          text: root.hostWidget && root.hostWidget.powered ? "Off" : "On"
          enabled: !root.busy
          onClicked: root.post(root.hostWidget && root.hostWidget.powered ? "/api/pod/off" : "/api/pod/on", {})
        }
      }

      Button {
        text: root.hostWidget && root.hostWidget.schedulePaused ? "Resume schedule" : "Pause schedule"
        enabled: !root.busy
        onClicked: root.post(root.hostWidget && root.hostWidget.schedulePaused ? "/api/schedule/resume" : "/api/schedule/pause", {})
      }

      Button {
        text: "Open Dashboard"
        onClicked: Qt.openUrlExternally(root.baseUrl + "/vitalctl")
      }
    }
  }
}
