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
  readonly property bool opened: hostWidget ? hostWidget.popupOpen === true : false

  function post(path, body) {
    var xhr = new XMLHttpRequest()
    xhr.open("POST", "http://127.0.0.1:4789" + path)
    xhr.setRequestHeader("Content-Type", "application/json")
    xhr.onreadystatechange = function() {
      if (xhr.readyState === XMLHttpRequest.DONE && root.hostWidget)
        root.hostWidget.reloadStatus()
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
          ? ("Level " + root.hostWidget.level)
          : "Power off"
        color: Commons.Color.popups.text
        font.family: Style.font.family
        font.pixelSize: Style.font.body
      }

      Row {
        spacing: Style.space(8)
        Button {
          text: "-2"
          onClicked: root.post("/api/pod/nudge", { delta: -2 })
        }
        Button {
          text: "+2"
          onClicked: root.post("/api/pod/nudge", { delta: 2 })
        }
        Button {
          text: root.hostWidget && root.hostWidget.powered ? "Off" : "On"
          onClicked: root.post(root.hostWidget && root.hostWidget.powered ? "/api/pod/off" : "/api/pod/on", {})
        }
      }

      Button {
        text: root.hostWidget && root.hostWidget.schedulePaused ? "Resume schedule" : "Pause schedule"
        onClicked: root.post(root.hostWidget && root.hostWidget.schedulePaused ? "/api/schedule/resume" : "/api/schedule/pause", {})
      }

      Button {
        text: "Open Dashboard"
        onClicked: Qt.openUrlExternally("http://127.0.0.1:4789/vitalctl")
      }
    }
  }
}
