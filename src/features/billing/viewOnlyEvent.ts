// The server refused a change because the plan has ended (any screen, any form).
export const VIEW_ONLY_EVENT = 'xs-view-only';
export const isViewOnlyError = (message: string) => /XS402|subscription has ended|read-only; renew/i.test(message);
