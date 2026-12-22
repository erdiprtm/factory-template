import { CONSENT_WHERE } from "@factory/core/analytics";
import { Button, Text } from "@factory/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Pressable, View } from "react-native";
import product from "../../../../product.config";
import { slots } from "../features/slots";
import { track } from "./analytics";
import { DocLink } from "./auth/consent-checks";
import { legalUrls } from "./auth/legal-links";
import { useMe } from "./auth/use-me";
import { firstResultSeen } from "./billing/placement";
import { useI18n } from "./i18n";
import { kvGet, kvSet } from "./kv";
import {
  marketingActive,
  marketingChoice,
  onMarketingChange,
  setMarketingChoice,
  syncMarketingConsent,
} from "./marketing";

const consent = product.marketing.consent;
const SHOWN_KEY = "factory.consent.shown";

/** Whether the product's moment to ask has come (D-107): first visit, after the first result, or signed in. */
export function askReached(askAt: typeof consent.askAt, state: { signedIn: boolean; firstResult: boolean }): boolean {
  if (askAt === "after_signup") return state.signedIn;
  if (askAt === "after_first_result") return state.firstResult;
  return true;
}

/**
 * UU PDP: asks for the "iklan/marketing" choice before any Pixel loads (D-034, D-107). Shown only
 * when this build tracks for ads (Pixel ID + production), the device has no choice yet, and the
 * product's moment to ask has come (`marketing.consent.askAt`). Two equal buttons: allowing and
 * declining are one tap each, nothing is pre-selected, and no choice is the same as no. The
 * product's own wording (`marketing.consent.copy`) replaces core's; the rules stay core's. It sits
 * below the screens in the layout (not over them), so it never covers content.
 *
 * Where (D-124): the root layout draws it under every screen, except while the signed-in tabs are
 * up: those draw it themselves, above the tab bar (`where="tabs"`), so it isn't pushed under it.
 * ✕ hides it until the app is opened again; that is no choice, so the Pixel stays off.
 */
export function MarketingBanner({ where = "root" }: { where?: "root" | "tabs" }) {
  useEffect(() => {
    if (where !== "tabs") return;
    tabsHosts += 1;
    emit();
    return () => {
      tabsHosts -= 1;
      emit();
    };
  }, [where]);
  const host = useSyncExternalStore(subscribe, hostState, hostState);
  if (host.dismissed || (where === "root" && host.tabs)) return null;
  return <Banner />;
}

// Which layout draws the banner, and whether it was closed for this app session.
let tabsHosts = 0;
let dismissed = false;
let snapshot = { tabs: false, dismissed: false };
const hostListeners = new Set<() => void>();
function emit(): void {
  snapshot = { tabs: tabsHosts > 0, dismissed };
  for (const l of hostListeners) l();
}
function subscribe(listener: () => void): () => void {
  hostListeners.add(listener);
  return () => hostListeners.delete(listener);
}
const hostState = () => snapshot;

function Banner() {
  const { t, locale } = useI18n();
  const me = useMe();
  const signedIn = Boolean(me.data?.user);
  const [state, setState] = useState({ active: false, undecided: false, firstResult: firstResultSeen() });
  useEffect(() => {
    const update = () =>
      void marketingActive().then((active) =>
        setState({ active, undecided: marketingChoice() === null, firstResult: firstResultSeen() }),
      );
    update();
    return onMarketingChange(update);
  }, []);
  const show =
    state.active && state.undecided && askReached(consent.askAt, { signedIn, firstResult: state.firstResult });
  useEffect(() => {
    // Counted once per device (first-party, D-107), so /admin can tell "no choice" from a choice.
    if (!show || kvGet(SHOWN_KEY)) return;
    kvSet(SHOWN_KEY, "1");
    track("consent_shown");
  }, [show]);
  if (!show) return null;

  const own = consent.copy[locale];
  const copy = {
    title: own?.title ?? t("marketing.banner.title"),
    body: own?.body ?? t("marketing.banner.body"),
    allow: own?.allow ?? t("marketing.banner.allow"),
    deny: own?.deny ?? t("marketing.banner.deny"),
  };
  function choose(choice: "granted" | "denied") {
    // Where it was chosen (D-175): the app's banner.
    track(choice === "granted" ? "consent_granted" : "consent_denied", { step: CONSENT_WHERE.banner });
    setMarketingChoice(choice);
    // Signed in already (askAt "after_signup"): the account records it now, not at the next sign-in.
    if (signedIn) void syncMarketingConsent(me.data?.marketingConsent ?? false);
  }
  if (consent.siteAskMode === "card") return <CardAsk copy={copy} onChoose={choose} />;
  return (
    <View role="region" aria-label={copy.title} className="gap-3 border-t border-border bg-card p-4">
      <View className="flex-row items-start justify-between gap-3">
        <Text className="flex-1 font-semibold text-foreground">{copy.title}</Text>
        <Pressable
          role="button"
          aria-label={t("common.close")}
          testID="consent-close"
          className="-m-2 min-h-11 min-w-11 items-center justify-center"
          onPress={() => {
            dismissed = true;
            emit();
          }}
        >
          <Text className="text-lg text-muted-foreground">✕</Text>
        </Pressable>
      </View>
      <Text variant="muted">{copy.body}</Text>
      {/* Same size, one tap each (D-107); allowStyle "primary" (D-132) fills "Izinkan". */}
      <View className="flex-row gap-3">
        <Button variant="outline" className="flex-1" testID="consent-deny" onPress={() => choose("denied")}>
          <Text>{copy.deny}</Text>
        </Button>
        <Button
          variant={consent.allowStyle === "primary" ? "default" : "outline"}
          className="flex-1"
          testID="consent-allow"
          onPress={() => choose("granted")}
        >
          <Text>{copy.allow}</Text>
        </Button>
      </View>
    </View>
  );
}

/**
 * The "card" look (D-175): the product's picture, the title in bold, the body with the Kebijakan
 * link, and two equal buttons (same size, border and weight; one tap each, nothing pre-selected).
 * Below the screens like the plain banner, so it never covers content; no ✕: it stays until answered.
 */
function CardAsk({
  copy,
  onChoose,
}: {
  copy: { title: string; body: string; allow: string; deny: string };
  onChoose: (choice: "granted" | "denied") => void;
}) {
  const { t } = useI18n();
  const Art = slots.consentBannerArt;
  const allowFill = consent.allowStyle === "primary" ? "bg-accent" : "bg-card";
  return (
    <View
      role="region"
      aria-label={copy.title}
      testID="consent-card"
      className="mx-3 mb-3.5 gap-3.5 rounded-[22px] border border-border bg-card p-4 shadow-lg"
    >
      <View className="flex-row items-start gap-3">
        {Art ? <Art /> : null}
        <View className="flex-1 gap-1">
          <Text className="text-[17px] font-bold leading-snug text-foreground">{copy.title}</Text>
          <Text className="text-sm text-muted-foreground">
            {copy.body} <DocLink href={legalUrls.privacy} label={t("marketing.banner.policy")} />
          </Text>
        </View>
      </View>
      <View className="flex-row gap-2.5">
        <Pressable
          role="button"
          testID="consent-deny"
          className="h-[50px] flex-1 items-center justify-center rounded-[14px] border-2 border-foreground bg-card"
          onPress={() => onChoose("denied")}
        >
          <Text className="font-bold text-foreground">{copy.deny}</Text>
        </Pressable>
        <Pressable
          role="button"
          testID="consent-allow"
          className={`h-[50px] flex-1 items-center justify-center rounded-[14px] border-2 border-foreground ${allowFill}`}
          onPress={() => onChoose("granted")}
        >
          <Text className="font-bold text-foreground">{`✓ ${copy.allow}`}</Text>
        </Pressable>
      </View>
    </View>
  );
}
