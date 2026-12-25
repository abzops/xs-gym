// XS Gym legal wording: ONE file for every legal sentence, the version people
// accept, and the seller details. A lawyer will change this file; nothing else
// needs to change. Source: claude/xs-gym-legal-drafts-2026-12-23.md (v2).
//
// Anything in [square brackets] is a placeholder still to be decided or supplied
// (grievance officer, bracketed times and choices). `npm run check:legal` lists them
// and fails, and CI runs it before a release, so nothing ships while one is left.
// It also fails until `effective` is a real date and `version` is no longer a draft.
// No address is shown anywhere (Abhinand, 23 Dec). The contact phones are one list:
// every phone line is built from it, and an empty list leaves the lines out (never a release blocker).
//
// Changing any accepted text (refund policy or terms) needs a new `version`:
// owners then accept again before their next payment.

/** The policy date (YYYY-MM-DD) and version: both must be final before a release. */
// v3 (24 Dec): point 8 now has the 2-day rule from the legal drafts (it replaces the 3 extra days).
// v5 (25 Dec): point 1 first explains XS Gym and Xelorsoft (Siva Sankar's correction); no personal phone numbers.
const VERSION = '2026-12-25-draft-v5';
const EFFECTIVE = '[date]';
/** Contact phones shown to customers. Empty since 25 Dec 2026 (Abhinand): no personal number is shown. The new
 *  business number goes here when Abhinand gives it; every phone line then comes back by itself. Empty = no phone lines. */
const CONTACT_PHONES: ReadonlyArray<{ number: string; name: string }> = [];
// Non-breaking spaces keep each number on one line in the policy text.
const CONTACT_PHONE = CONTACT_PHONES.map((p) => `${p.number.replace(/ /g, '\u00a0')} (${p.name})`).join(', ');
const SELLER = 'Abhinand, trading as Xelorsoft';
const EMAIL = 'support@xelorsoft.com';
const GRIEVANCE = `[Name], Grievance Officer${CONTACT_PHONE ? `, ${CONTACT_PHONE}` : ''}, ${EMAIL}`;

export const LEGAL = {
  version: VERSION,
  effective: EFFECTIVE,

  seller: {
    name: SELLER,
    business: 'a sole proprietorship',
    /** Empty for now: the line is hidden wherever it would show. */
    phone: CONTACT_PHONE,
    phones: CONTACT_PHONES,
    email: EMAIL,
  },

  grievance: { name: '[Name]', phone: CONTACT_PHONE, email: EMAIL },

  links: {
    terms: 'legal/terms',     // app pages, relative to the app's address
    refunds: 'legal/refunds',
    privacy: 'https://xelorsoft.com/privacy',
  },

  /** Above the Pay button and on the Subscription page. */
  refundShort:
    "You had a free trial, so we don't refund if you change your mind. Failed or double payments are refunded in full. " +
    'If you paid too much, we refund the extra. If XS Gym stops working because of our fault, we add those days to your plan. ' +
    "If we can't fix a serious fault, we refund the unused period.",

  /** The tick box before payment. It always starts empty. */
  acceptLabel: 'I have read and agree to the XS Gym Terms and the Refund and Cancellation Policy.',

  receipt: {
    title: 'Payment receipt',
    gstLine: 'GST not charged. The supplier is not registered under GST.',
    paidThrough: 'Paid online through Razorpay.',
    softwareLine: 'This receipt is for the XS Gym software. It is not for gym membership fees.',
    computerLine: 'Computer-generated receipt. No signature needed.',
  },

  /** Full Refund and Cancellation Policy (Part 1). Paragraphs separated by blank lines; "## " starts a heading. */
  refundPolicy: `## Refund and cancellation policy

Effective ${EFFECTIVE}. Seller: ${SELLER}.

## 1. Try first, then pay
Every new gym gets a free trial, and no card is needed. Please use it to check that XS Gym suits you.

## 2. No automatic payments
You pay for one month or one year at a time. Nothing renews by itself.

## 3. Cancelling
You can cancel at any time in Subscription. You keep your plan until the paid period ends. After that you can still see and download your data, but you can't make changes.

## 4. When we don't refund
We don't refund if you change your mind, stop using XS Gym, or use only part of a paid period by your own choice.

## 5. When we do refund
- Money left your account, but the payment failed: your bank or payment company should return it by itself (see point 6). If the money reached us but your plan didn't start, we refund it in full.
- You paid twice for the same period: we refund the extra payment in full.
- You were charged the wrong amount: we refund the extra.
- XS Gym has a serious fault that we can't fix: we refund the unused period (see point 7).
- [We close XS Gym, or end your account when you did nothing wrong: we refund the unused period.]

## 6. Failed payments
For UPI payments to a business and online card payments, Reserve Bank of India rules say the money must be returned automatically within 5 days after the payment date. If it is later, the rules set ₹100 for each day of delay. This comes from the bank or payment system, not from Xelorsoft. If you don't get it, contact your bank and write to us, and we will help you follow it up.

## 7. If XS Gym is not available or has a serious fault
- If you can't use XS Gym because of our fault, we add those days to your plan. [Any day with more than 4 hours of downtime counts as one day.]
- If we can't fix a serious fault, we refund the unused period. [A serious fault is one that stops you from using a main part of XS Gym, such as members or payments. If it isn't fixed within 7 days after you tell us, you can ask for this refund.]
- [We count the unused period by days, from the day you told us about the fault. Example: you paid ₹4,990 for 365 days and 200 days are left. You get 4,990 × 200 ÷ 365 = ₹2,734.]
- This does not cover problems with your internet, phone or bank.

## 8. How to ask
Write to support@xelorsoft.com with your gym name, payment date and Razorpay payment ID. We reply within [2 working days]. After we agree, we start the refund within [3 working days]. It goes back to the same account or card you paid from, and usually arrives in 5 to 7 working days.

## 9. Your legal rights
Nothing here takes away a right that the law gives you.

## 10. Complaints
${GRIEVANCE}. We confirm your complaint within 48 hours and answer within one month.`,

  /** XS Gym Terms (Part 2). */
  terms: `## XS Gym Terms

Effective ${EFFECTIVE}.

## 1. Who we are
XS Gym is an online app that helps a gym run its members, memberships, payments and reports. Xelorsoft is the name we use to make and sell business apps such as XS Gym. Sold by ${SELLER}. ${CONTACT_PHONE ? `Phone: ${CONTACT_PHONE}. ` : ''}Email: ${EMAIL}. "You" means the gym or business that uses XS Gym.

## 2. Agreeing
You agree to these Terms when you tick the box and create an account, or when you pay. You must be 18 or older and allowed to act for the gym.

## 3. What you get
XS Gym is an online app to manage members, memberships, payments, expenses, staff logins and reports. Your plan decides the limits and features. They are shown before you pay.

## 4. Free trial
The trial length is shown when you sign up. No card is needed. If you don't pay when it ends, you can still see and download your data, but you can't make changes.

## 5. Price and payment
Plans are for one branch, for one month or one year, paid in advance through Razorpay. The price you see is the full price. We don't charge GST now, because we are not registered for it. If that changes, we tell you before your next payment.

## 6. No automatic renewal
Each payment buys one period. We can change prices for later periods, but never for a period you have paid for. We tell you at least [30 days] before.

## 7. Changing your plan
A bigger plan starts at once, and we take off the value of your unused days. A smaller plan starts when your paid period ends.

## 8. When a trial or paid period ends
We remind you in the app before the end. After the end you have 2 more days to pay, and the app works as usual. If you pay in those 2 days, your new period starts from the day the old one ended. If you don't pay, you can still see and download your data, but you can't make changes. If you pay later, your new period starts on the day you pay, less the 2 days you already used. This is the same if you cancelled.

## 9. Refunds
Our Refund and Cancellation Policy is part of these Terms.

## 10. Your account
Give each person their own login, and keep passwords private. You are responsible for what your staff do in the app. Tell us quickly if someone gets in without permission.

## 11. Your members' data
The data you enter belongs to you. You decide what to collect and why. We use it only to run and support XS Gym for you, and to follow the law. You must:
- have the right to collect it, and tell your members how you use it
- get a parent's permission for members under 18, where the law needs it
- keep medical details, ID numbers and card numbers out of notes.

We keep the data protected, and we tell you without delay if we learn of a leak that affects you.

## 12. Keep your own copy
Please download your data often. We work to keep it safe, but we can't promise to restore lost data.

## 13. XS AI
XS AI can make mistakes. Check every action before you approve it, and check numbers before you rely on them. It uses outside AI companies, as our Privacy Policy explains.

## 14. WhatsApp messages
XS Gym prepares a message, and you send it from your own WhatsApp. Only message people who agreed to hear from you.

## 15. Fair use
Don't break the law with XS Gym, try to enter other gyms' data, attack or copy the app, or resell it without our written permission.

## 16. Availability
We try to keep XS Gym running all the time, but we can't promise it will never stop. If it stops because of our fault, we add those days to your plan. If we can't fix a serious fault, we refund the unused period, as our Refund and Cancellation Policy explains.

## 17. Pausing or ending
We can pause an account that breaks these Terms, puts others at risk or breaks the law. We tell you first when we can, and let you download your data unless the law stops us. [If we end your account when you did nothing wrong, we refund the unused period.]

## 18. Closing your account
Write to support@xelorsoft.com from the owner's email. We delete your gym's data within [90 days], except records the law or our payment company needs us to keep.

## 19. Our responsibility
As far as the law allows, we are not responsible for lost profit or indirect loss, and the most we pay is what you paid us in the last 12 months. This doesn't limit responsibility that the law doesn't let us limit.

## 20. Changes
We tell you in the app or by email before an important change starts.

## 21. Law and disputes
Write to us first, so we can try to fix the problem. Indian law applies, and courts in Kerala decide disputes. If you are a consumer under the law, you can also use the consumer commission near you.

## 22. Contact and complaints
${GRIEVANCE}.`,
} as const;

/** What stops a release: every [placeholder] left, a missing policy date, a draft version. Empty = ready. */
export function legalBlockers(): string[] {
  const out = legalPlaceholders().filter((p) => p !== '[date]');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(LEGAL.effective)) out.unshift('policy date (effective) is not set');
  if (/draft/i.test(LEGAL.version)) out.unshift(`version "${LEGAL.version}" is still a draft`);
  return out;
}

/** Every [placeholder] still left in the legal wording. Empty = ready to publish. */
export function legalPlaceholders(): string[] {
  const found = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === 'string') for (const m of v.matchAll(/\[[^\]\n]+\]/g)) found.add(m[0].length > 60 ? `${m[0].slice(0, 57)}…]` : m[0]);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(LEGAL);
  return [...found];
}
