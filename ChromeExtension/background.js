// Clicking the toolbar icon (or the shortcut, or the page's right-click menu) opens the
// caption panel. That click is also what lets the panel capture this tab's sound: Chrome
// allows tab capture only on a tab where the user invoked the extension.

const MENU_ID = 'meetingcaption-open';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: MENU_ID, title: 'MeetingCaption 자막 패널 열기', contexts: ['page', 'video', 'audio'] });
});

function openPanel(tab) {
  if (!tab?.windowId) return;
  // Must run inside the click's user gesture, so no await before it.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  chrome.runtime.sendMessage({ type: 'mc-invoked', tabId: tab.id }).catch(() => {});
}

chrome.action.onClicked.addListener(openPanel);
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID) openPanel(tab);
});
