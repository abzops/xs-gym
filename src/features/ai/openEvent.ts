/** Window event that asks the shell to open the XS AI sheet (Home's "Ask XS AI" row). */
export const XS_AI_OPEN = 'xs-ai-open';
export const openXsAi = () => window.dispatchEvent(new CustomEvent(XS_AI_OPEN));
