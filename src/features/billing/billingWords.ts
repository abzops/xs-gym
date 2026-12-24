// XS Gym words for the Subscription page, pay sheet, back-from-Razorpay states and the view-only
// sheet, in English and Malayalam (UX review of 24 Dec 2026, section B). Dates, amounts and plan
// names are passed in. The refund text, links and Terms tick are legal text: English only until
// the lawyer gives a Malayalam version (they live in the legal file, not here).
import type { Lang } from '../../lib/lang';

export const BILLING_WORDS = {
  en: {
    pageTitle: 'Subscription',
    choosePlan: 'Choose a plan',
    changeOrRenew: 'Change or renew',
    // black card while a plan-end notice is active
    cardEnded: (trial: boolean): string => (trial ? 'Free trial ended' : 'Plan ended'),
    cardEndedText: (by: string) => `Pay before ${by}. Until then the app works as usual.`,
    cardViewOnly: 'View only for now',
    cardViewOnlyText: 'Your plan has ended. Pay to add or change again. Nothing is deleted.',
    choose: (plan: string, price: string) => `Choose ${plan} · ${price}`,
    // pay sheet
    toPay: 'To pay', starts: 'Starts', ends: 'Ends',
    startsWhenYouPay: 'When you pay', endsAfter: (months: number) : string => (months >= 12 ? '12 months after you pay' : '1 month after you pay'),
    noRenew: 'Nothing renews by itself. No automatic payment.',
    pay: (amount: string) => `Pay ${amount}`,
    opening: 'Opening Razorpay…',
    next: "Next: pay by UPI, card or net banking on Razorpay's page. Then you come back here.",
    tickFirst: 'Tick the box above to pay',
    carry: (amount: string, days: number, plan: string) => `Your unused ${amount} becomes ${days} extra days of ${plan}.`,
    month: (months: number) : string => (months >= 12 ? '12 months' : '1 month'),
    // back from Razorpay
    checking: 'Checking your payment…',
    notConfirmedTitle: 'We have not received the payment yet.',
    notConfirmedText: (email: string) => `If money has left your account, don't pay again. Wait a minute, then tap Check again. Still not here? Write to ${email}`,
    checkAgain: 'Check again',
    cancelled: 'The payment was not completed. Choose a plan below and try again.',
    paidTitle: 'Payment received',
    paidAmount: (amount: string) => `${amount} paid`,
    worksUntil: (date: string) => `Works until ${date}`,
    done: 'Done',
    receiptNo: 'Receipt no.',
    testPayment: 'Test payment',
    testNoChange: (invoice: string) => `Test payment received (${invoice}). Test payments don't change your plan.`,
    // view-only sheet
    viewOnlyTitle: 'View only for now',
    viewOnlyOwner: 'Your plan has ended. Pay to add or change anything. All your data is safe here.',
    viewOnlyStaff: "The gym's plan has ended. Please tell the owner.",
    payBtn: 'Pay', later: 'Later', ok: 'OK',
  },
  ml: {
    pageTitle: 'സബ്സ്ക്രിപ്ഷൻ',
    choosePlan: 'ഒരു പ്ലാൻ എടുക്കൂ',
    changeOrRenew: 'പ്ലാൻ മാറ്റാം / പുതുക്കാം',
    cardEnded: (trial: boolean): string => (trial ? 'ഫ്രീ ട്രയൽ കഴിഞ്ഞു' : 'പ്ലാൻ കഴിഞ്ഞു'),
    cardEndedText: (by: string) => `${by}-ന് മുമ്പ് പണം അടയ്ക്കൂ. അതുവരെ ആപ്പ് പഴയതുപോലെ ഉപയോഗിക്കാം.`,
    cardViewOnly: 'ഇപ്പോൾ കാണാൻ മാത്രം',
    cardViewOnlyText: 'പ്ലാൻ കഴിഞ്ഞു. തുടരാൻ പണം അടയ്ക്കൂ. ഒന്നും ഡിലീറ്റ് ആയിട്ടില്ല.',
    choose: (plan: string, price: string) => `${plan} എടുക്കാം · ${price}`,
    toPay: 'അടയ്ക്കേണ്ടത്', starts: 'തുടങ്ങുന്നത്', ends: 'തീരുന്നത്',
    startsWhenYouPay: 'പണം അടയ്ക്കുമ്പോൾ', endsAfter: (months: number) : string => (months >= 12 ? 'അതിനു ശേഷം 12 മാസം' : 'അതിനു ശേഷം 1 മാസം'),
    noRenew: 'തനിയെ പുതുക്കില്ല. പണം തനിയെ പിടിക്കില്ല.',
    pay: (amount: string) => `${amount} അടയ്ക്കാം`,
    opening: 'Razorpay തുറക്കുന്നു…',
    next: 'അടുത്തത് Razorpay പേജ്: UPI, കാർഡ്, നെറ്റ് ബാങ്കിങ്. അതു കഴിഞ്ഞ് ഇവിടേക്ക് തിരിച്ചുവരും.',
    tickFirst: 'പണം അടയ്ക്കാൻ മുകളിലെ ബോക്സിൽ ടിക് ചെയ്യൂ',
    carry: (amount: string, days: number, plan: string) => `ബാക്കിയുള്ള ${amount}, ${plan}-ന്റെ ${days} അധിക ദിവസങ്ങളായി ചേർക്കും.`,
    month: (months: number) : string => (months >= 12 ? '12 മാസം' : '1 മാസം'),
    checking: 'പേയ്‌മെന്റ് നോക്കുന്നു…',
    notConfirmedTitle: 'പണം ഇതുവരെ കിട്ടിയിട്ടില്ല.',
    notConfirmedText: (email: string) => `അക്കൗണ്ടിൽ നിന്ന് പണം പോയെങ്കിൽ വീണ്ടും അടയ്ക്കരുത്. ഒരു മിനിറ്റ് കഴിഞ്ഞ് "വീണ്ടും നോക്കൂ" അമർത്തൂ. എന്നിട്ടും ശരിയായില്ലെങ്കിൽ ${email}-ലേക്ക് എഴുതൂ`,
    checkAgain: 'വീണ്ടും നോക്കൂ',
    cancelled: 'പേയ്‌മെന്റ് പൂർത്തിയായില്ല. താഴെ പ്ലാൻ എടുത്ത് വീണ്ടും ശ്രമിക്കൂ.',
    paidTitle: 'പണം കിട്ടി',
    paidAmount: (amount: string) => `${amount} അടച്ചു`,
    worksUntil: (date: string) => `${date} വരെ ഉപയോഗിക്കാം`,
    done: 'ശരി',
    receiptNo: 'രസീത് നമ്പർ',
    testPayment: 'ടെസ്റ്റ് പേയ്‌മെന്റ്',
    testNoChange: (invoice: string) => `ടെസ്റ്റ് പേയ്‌മെന്റ് കിട്ടി (${invoice}). ടെസ്റ്റ് പേയ്‌മെന്റ് പ്ലാൻ മാറ്റില്ല.`,
    viewOnlyTitle: 'ഇപ്പോൾ കാണാൻ മാത്രം',
    viewOnlyOwner: 'പ്ലാൻ കഴിഞ്ഞു. പുതിയത് ചേർക്കാനോ മാറ്റാനോ പണം അടയ്ക്കൂ. നിങ്ങളുടെ വിവരങ്ങളെല്ലാം ഇവിടെത്തന്നെ ഉണ്ട്.',
    viewOnlyStaff: 'ജിമ്മിന്റെ പ്ലാൻ കഴിഞ്ഞു. ദയവായി ഉടമയോട് പറയൂ.',
    payBtn: 'പണം അടയ്ക്കാം', later: 'പിന്നീട്', ok: 'ശരി',
  },
} satisfies Record<Lang, unknown>;

export type BillingWords = (typeof BILLING_WORDS)['en'];
export const billingWords = (lang: Lang): BillingWords => BILLING_WORDS[lang];
