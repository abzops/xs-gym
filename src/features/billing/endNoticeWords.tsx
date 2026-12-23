// XS Gym words for the shared plan-end notice (src/components/end-notice).
// Every date and number comes from the server's end_notice; none is fixed here.
import type { BannerWords, PopupWords } from '../../components/end-notice/EndNotice';
import { dateTimeEn, dateTimeMl } from '../../components/end-notice/endDates';
import type { EndNotice } from '../../lib/billingApi';

const thing = (n: EndNotice) => (n.kind === 'trial' ? 'Your free trial' : 'Your plan');

function endsIn(n: EndNotice): string {
  const d = n.days_left ?? 0;
  return d <= 0 ? `${thing(n)} ends today` : d === 1 ? `${thing(n)} ends tomorrow` : `${thing(n)} ends in ${d} days`;
}

/** Banner text. `payHref` = the owner's Subscription page; null for staff. */
export function bannerWords(n: EndNotice, payHref: string | null): BannerWords {
  const action = payHref ? { label: 'Pay', href: payHref } : undefined;
  switch (n.stage) {
    case 'ending': return { text: endsIn(n), tone: 'info', action };
    case 'pay_by': return { text: `Pay by ${dateTimeEn(n.pay_by)}`, tone: 'warn', action };
    case 'last_day': return { text: 'Last day to pay', tone: 'warn', action };
    default: return { text: 'View only', tone: 'bad', action, hint: payHref ? undefined : 'Please tell the owner' };
  }
}

/** Popup after the end, during the extra days. English and Malayalam together (no app language setting yet). */
export function popupWords(n: EndNotice, isOwner: boolean): PopupWords {
  const last = n.stage === 'last_day';
  const en = dateTimeEn(n.pay_by), ml = dateTimeMl(n.pay_by);
  return {
    sections: [
      { lang: 'en', title: n.kind === 'trial' ? 'Your free trial has ended' : 'Your plan has ended', lines: [
        ...(last ? [<b key="l">Today is the last day to pay.</b>] : []),
        <>Pay by <b>{en}</b> to keep adding members and payments.</>,
        'After that you can only view and download. Nothing is deleted.',
        ...(!isOwner ? [<b key="o">Please tell the owner.</b>] : []),
      ] },
      { lang: 'ml', title: n.kind === 'trial' ? 'നിങ്ങളുടെ സൗജന്യ ട്രയൽ കഴിഞ്ഞു' : 'നിങ്ങളുടെ പ്ലാൻ കഴിഞ്ഞു', lines: [
        ...(last ? [<b key="l">പണം അടയ്ക്കാൻ ഇന്ന് അവസാന ദിവസമാണ്.</b>] : []),
        <>അംഗങ്ങളെയും പേയ്മെന്റുകളും തുടർന്നും ചേർക്കാൻ <b>{ml}</b>-നകം പണം അടയ്ക്കുക.</>,
        'അതിനു ശേഷം കാണാനും ഡൗൺലോഡ് ചെയ്യാനും മാത്രമേ കഴിയൂ. ഒന്നും ഡിലീറ്റ് ആകില്ല.',
        ...(!isOwner ? [<b key="o">ദയവായി ഉടമയെ അറിയിക്കുക.</b>] : []),
      ] },
    ],
    primary: isOwner ? 'Pay · പണം അടയ്ക്കുക' : 'OK · ശരി',
    secondary: isOwner ? 'Later · പിന്നീട്' : undefined,
  };
}

/** One sentence for the Subscription page. */
export function statusWords(n: EndNotice): string {
  const by = dateTimeEn(n.pay_by);
  switch (n.stage) {
    case 'ending': return `${endsIn(n)}. Pay before then and the new period starts when this one ends.`;
    case 'pay_by': case 'last_day':
      return `${thing(n)} has ended. Everything works until ${by}. Pay by then to keep adding members and payments; the new period starts from the day it ended.`;
    default: return `${thing(n)} ended and the time to pay ended on ${by}. You can view and download; nothing is deleted. Pay to make changes again.`;
  }
}
