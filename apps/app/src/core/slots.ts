// Display slots for core screens (D-054). A product fills them in src/features/slots.tsx to change
// how a core screen LOOKS; core keeps everything else: state, validation, consent checkboxes and the
// accept button (UU PDP), requireAccess, prices from config and "no web prices on native".
// A slot only gets finished, display-ready props: it can't submit, skip or unlock anything.
import type { QuizAnswer, QuizAnswers, QuizInfo, QuizStep } from "@factory/core/quiz";
import type { ComponentType, ReactNode } from "react";
import type { Locale, MessageKey } from "./i18n";

export type QuizStepSlotProps = {
  step: QuizStep<MessageKey>;
  /** The current answer, if the user already answered this step (e.g. after "back"). */
  value: QuizAnswer | undefined;
  /**
   * Every answer so far (D-094), keyed by step id, already validated by core: read-only, for
   * display (a bubble that reacts to the goal, live targets from earlier numbers).
   */
  answers: Readonly<QuizAnswers>;
  /** Core validates (isValidAnswer) and ignores invalid answers, so the slot can't skip a step. */
  onAnswer: (value: QuizAnswer) => void;
  /** Go back one step; undefined on the first step. */
  back: (() => void) | undefined;
  progress: { step: number; total: number };
  t: (key: MessageKey) => string;
  /**
   * The consent under this step isn't ticked yet (D-074): an answer won't go on. A slot may dim its
   * options; core's consent row says what to do.
   */
  locked?: boolean;
  /**
   * The visitor answered without ticking the consent (D-124). Core's row already shows "Centang
   * persetujuan dulu, ya"; a slot may also point at it (scroll, shake, highlight).
   */
  consentMissing?: boolean;
};

/**
 * One info screen of the quiz (D-129): an intro, an "analysis" of the answers so far, a proof
 * screen. Display only: `next` goes on, nothing is answered or stored.
 */
export type QuizInfoSlotProps = {
  step: QuizInfo<MessageKey>;
  /** Every answer so far (D-094), read-only: e.g. "Budi, ini yang kami lihat dari jawabanmu". */
  answers: Readonly<QuizAnswers>;
  next: () => void;
  back: (() => void) | undefined;
  /** Counts info screens too, so the bar moves on them. */
  progress: { step: number; total: number };
  t: (key: MessageKey) => string;
};

export type DigitalBuyState = "idle" | "badEmail" | "paying" | "error";

/**
 * The buy page of a one-time digital purchase, /beli/<id> (D-131, web only). The slot draws the
 * page (hero, cover, what's inside, FAQ) and places core's three pieces where it likes: they must
 * all be shown (a test in every product renders the slot and looks for them). Core keeps the email
 * check, the checkout, the consents it records and the redirect.
 */
// Both digital slots render inside core's ScrollView (the web export locks body scrolling): a slot
// brings no ScrollView of its own (D-131).
export type DigitalBuySlotProps = {
  /** priceText: the config's price, formatted ("Rp149.000"); never type a price in the slot. */
  product: {
    id: string;
    label: string;
    priceIdr: number;
    priceText: string;
    /** D-136: the normal price to strike through while a sale runs ("Rp149.000"), else null. */
    listPriceText: string | null;
    /** The sale's label ("Diskon akhir tahun · sampai 31 Des"), else null. */
    saleLabel: string | null;
  };
  state: DigitalBuyState;
  /** The labelled email input with its hint and error (testID buy-email). */
  emailField: ReactNode;
  /** "Bayar <price>" with the payment error above it (testID buy-pay). */
  payButton: ReactNode;
  /** "Dengan klik Bayar, kamu setuju dengan Syarat & Ketentuan dan Kebijakan Privasi" (testID buy-agree). */
  agree: ReactNode;
  t: (key: MessageKey) => string;
};

/**
 * The thank-you page after paying (D-131, web only), once the status is known. `download` (paid:
 * the button and "also sent to <email>") and `resend` are core's and must be shown when given.
 * The product adds its own: "Mulai Hari 1", the app offer.
 */
export type DigitalThanksSlotProps = {
  status: "pending" | "paid" | "failed" | "expired";
  /** Still pending after a few minutes: "the link will be emailed once the payment arrives". */
  slow: boolean;
  product: { id: string; label: string };
  email: string;
  download: ReactNode | null;
  resend: ReactNode | null;
  t: (key: MessageKey) => string;
};

export type HeaderSlotProps = { title: string; subtitle: string };

export type PlanCardSlotProps = {
  plan: { id: string; label: string; note?: string; months: number; bonusMonths?: number; tier?: string };
  /** Formatted by core, e.g. "Rp249.000": the price charged now (the founder price while it lasts, D-116). */
  price: string;
  /** "+ bonus 2 bulan" when the plan has bonusMonths (D-116), else null. */
  bonus?: string | null;
  /** "Harga founder · 37 slot tersisa" or "Diskon Tahun Baru · berlaku sampai 31 Januari" while it lasts (D-116, D-152), else null. */
  founder?: string | null;
  /** The normal price, to strike through, while the founder price lasts (D-116), else null. */
  normalPrice?: string | null;
  perWeek: string;
  highlighted: boolean;
  /** e.g. "Hemat Rp49.000 (16%) dibanding 6 bulan", for the highlighted plan only. */
  saving: string | null;
  bestLabel: string;
  buyLabel: string;
  /** Starts core's checkout for this plan. */
  onBuy: () => void;
  busy: boolean;
};

export type TabItemSlotProps = {
  label: string;
  active: boolean;
  /** The tab's icon from features/nav.ts, if any. */
  Icon?: ComponentType<{ size: number; color: string }>;
  /** Theme colors (native SVG can't read CSS variables). */
  colors: { primary: string; mutedForeground: string; foreground: string; accent: string };
};

export type QuizSummaryBodySlotProps = {
  /** The product's plan lines (quiz.summary), translated. */
  lines: string[];
  /** The answers, translated and formatted for the locale ("71,5 kg"). */
  recap: { title: string; value: string }[];
  /** The raw answers by step id (D-094), read-only, for numbers the product derives from them. */
  answers: Readonly<QuizAnswers>;
  /**
   * Change one earlier answer from the summary (D-098), e.g. a "Hari latihan" selector. Core
   * validates it (a step of this quiz, isValidAnswer), saves it and redraws the summary; it returns
   * false and changes nothing when the answer is refused. Consent and the "next" button stay core's.
   */
  onChange: (stepId: string, value: QuizAnswer) => boolean;
};

export type PricingFooterSlotProps = {
  /** The payment methods as compact labels ("QRIS", "VA BRI · BNI"), from config. */
  methods: string[];
  /** The user has access now (a renewal, not a first purchase). */
  hasAccess: boolean;
  t: (key: MessageKey) => string;
};

export type BillingReturnSlotProps = {
  state: "checking" | "paid" | "failed" | "timeout";
  /** Core's text for the state. */
  text: string;
  /** The payment is final (paid or failed). */
  done: boolean;
  /**
   * Show the "home" button (D-124): the payment is final, or still unconfirmed after the wait (or
   * there was no payment id). Never leave the screen without a way out.
   */
  showHome: boolean;
  homeLabel: string;
  onHome: () => void;
  /** "Cek lagi": another round of polling, when still unconfirmed after the wait; else null. */
  onRetry: (() => void) | null;
  retryLabel: string;
  /** Paid: when the user's access now ends, formatted for the locale ("12 Okt 2027"), D-098. */
  accessUntil: string | null;
  /** The same moment as an ISO string, for a product's own formatting. */
  accessUntilIso: string | null;
};

export type CenterActionSlotProps = {
  /**
   * "bottom": the phone tab bar's middle (room for a raised round button); "top": the wide web bar;
   * "side": the desktop sidebar, under the links (D-144).
   */
  placement: "bottom" | "top" | "side";
  /** Theme colors (native SVG can't read CSS variables). */
  colors: { primary: string; primaryForeground: string; mutedForeground: string; foreground: string };
};

export type AccountSectionsSlotProps = {
  t: (key: MessageKey) => string;
  locale: Locale;
};

export type AdminPanelSlotProps = {
  t: (key: MessageKey) => string;
  locale: Locale;
};

export type CoreSlots = {
  /** One quiz step (question + input): e.g. a chat bubble with a stepper for numbers. */
  quizStep?: ComponentType<QuizStepSlotProps>;
  /** An info screen between questions (D-129). Default: title, body, image and the cta button. */
  quizInfo?: ComponentType<QuizInfoSlotProps>;
  /** /beli/<id>, a one-time digital purchase (D-131): the page around core's email, Bayar and consent line. */
  digitalBuy?: ComponentType<DigitalBuySlotProps>;
  /** /beli/terima-kasih (D-131): the page around core's download and resend pieces. */
  digitalThanks?: ComponentType<DigitalThanksSlotProps>;
  /**
   * The buy page's "Bayar" button look (D-131), e.g. the lander's raised, shining, pressable CTA:
   * classes merged onto core's button and its label (`active:` for the pressed state). The button,
   * its price and its action stay core's.
   */
  digitalPayClassName?: string;
  digitalPayTextClassName?: string;
  /** "Rencana kamu siap" header. */
  quizSummaryHeader?: ComponentType<HeaderSlotProps>;
  /** The summary's plan lines and answer recap (D-058). The "next" and "back" buttons stay core's. */
  quizSummaryBody?: ComponentType<QuizSummaryBodySlotProps>;
  /** Back from the payment provider (D-058). Core polls the status and decides the state. */
  billingReturn?: ComponentType<BillingReturnSlotProps>;
  /**
   * `stage` (display only, D-086): "email" while asking for the address, "sent" on "Cek email kamu",
   * so a slot can hide what doesn't fit there (e.g. a "no account yet? try the quiz" link).
   */
  signInHeader?: ComponentType<HeaderSlotProps & { productName: string; stage: "email" | "sent" }>;
  /** /consent and the pre-signup consent gate. The checkboxes and button stay core's. */
  consentHeader?: ComponentType<HeaderSlotProps & { where: "account" | "anonymous" }>;
  /**
   * The picture on the "card" marketing ask (D-175, `marketing.consent.siteAskMode: "card"`), about
   * 46 px, left of the words (e.g. the product's mascot). Display only; the buttons stay core's.
   */
  consentBannerArt?: ComponentType;
  pricingIntro?: ComponentType<HeaderSlotProps>;
  /**
   * Under the plan cards on /pricing (D-098): e.g. a short FAQ, which above the plans would push the
   * buy buttons off a small screen. Display only; web only, like the plans (native shows no prices).
   */
  pricingFooter?: ComponentType<PricingFooterSlotProps>;
  /**
   * The product's own wording for a core button, as one of its message keys (D-098). quizSummaryCta:
   * the summary's "next" button, e.g. "Foto makanan pertamaku" when the quiz leads to a free first use.
   */
  labels?: { quizSummaryCta?: MessageKey };
  /** One plan on /pricing and in UpgradePrompt (web only: native never shows prices). */
  planCard?: ComponentType<PlanCardSlotProps>;
  /** The content of one bottom tab; core keeps the press target, role and navigation. */
  tabItem?: ComponentType<TabItemSlotProps>;
  /** Extra classes for the bottom tab bar container. */
  tabBarClassName?: string;
  /**
   * The product's center action (D-111), e.g. a raised camera button: rendered between the two
   * halves of the bottom tabs, and after the links in the wide web bar. It handles its own press
   * (so a web file picker opens inside the tap) and supplies its own role="button" and label. Not a
   * tab: it doesn't count toward MAX_TABS. Import native-only modules (expo-router, expo-image-picker,
   * expo-haptics) inside the component, e.g. `await import(...)` on mount or press, not at the top of
   * the file: template tests import features/slots without mocks, and vitest can't load them.
   */
  centerAction?: ComponentType<CenterActionSlotProps>;
  /**
   * The bottom of the desktop sidebar (D-144, nav.desktop "side"): e.g. a streak and an avatar.
   * Display only; the links above stay core's.
   */
  sideNavFooter?: ComponentType<{ colors: CenterActionSlotProps["colors"] }>;
  /** Icons for the tabs core adds (D-058): Beranda (without product tabs), Akun, Admin. */
  coreTabIcons?: Partial<Record<"home" | "account" | "admin", ComponentType<{ size: number; color: string }>>>;
  accountHeader?: ComponentType<HeaderSlotProps & { productName: string; logo: string }>;
  /**
   * The product's own cards on Akun (D-124), under the profile card: links to its settings screens
   * ("Target & goal", "Grafik", "Program saya"). Display and navigation only; the subscription,
   * privacy and deletion cards stay core's.
   */
  accountSections?: ComponentType<AccountSectionsSlotProps>;
  /**
   * The product's own section on /admin (D-100), under the unit economics: e.g. scan feedback from
   * a product table. Core renders it only for admins; its data comes from the product's own API
   * route, guarded on the server with core's `requireAdmin` (apps/api/src/core/require-admin.ts, D-125).
   */
  adminPanel?: ComponentType<AdminPanelSlotProps>;
};
