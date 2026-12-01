/*
 * Browser tab title: "<open conversation> | Inbox | <workspace>", like Intercom, or just the workspace name
 * when nothing is open. Notification titles ("(2) New Message | …") replace it until the tab is looked at.
 */
let page = '';

export const baseTitle = (workspaceName: string) => (page ? `${page} | Inbox | ${workspaceName}` : workspaceName);

/** Sets the open conversation's part of the title ('' when none is open). */
export function setPageTitle(next: string, workspaceName: string) {
  page = next;
  if (typeof document !== 'undefined' && !document.title.startsWith('(')) document.title = baseTitle(workspaceName);
}
