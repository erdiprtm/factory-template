import {
  bonusLine,
  comparedPlan,
  highlightedPlan,
  methodChips,
  offerEndDate,
  pakasirMethodsFor,
  perWeekIdr,
  planGroups,
  savingVs,
} from "@factory/core/pricing";
import { Badge, Button, Card, CardDescription, CardHeader, CardTitle, ErrorText, Text } from "@factory/ui";
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import product from "../../../../../product.config";
import { slots } from "../../features/slots";
import { track } from "../analytics";
import { api } from "../api";
import { formatIdr } from "../format";
import { useI18n } from "../i18n";
import { fbIds } from "../marketing";
import { busyRetryMs } from "./guest-checkout";
import { openCheckout } from "./open-checkout";
import { showsWebPrices } from "./web-prices";

// Pakasir has no hosted page in the template: the app shows the method choice and the QR / VA.
const ownCheckout = product.payments.provider === "pakasir";

type LivePrice = {
  priceIdr: number;
  founder: { priceIdr: number; left: number | null; kept: boolean; endsAt: string | null; label: string | null } | null;
};

/**
 * Each plan's price right now (D-116). Only with pricing.founderPrice or founderRenewal (D-141) on:
 * the founder price, its slots left, and whether this buyer keeps it come from the server
 * (GET /api/pricing), which also decides the amount at checkout. Until it answers, or when it
 * fails, the normal prices show.
 */
function useLivePrices(): Record<string, LivePrice> {
  const [live, setLive] = useState<Record<string, LivePrice>>({});
  useEffect(() => {
    if (!product.pricing.founderPrice && !product.pricing.founderRenewal) return;
    let alive = true;
    api.api.pricing
      .$get()
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (alive && body) setLive(Object.fromEntries(body.plans.map((p) => [p.id, p])));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return live;
}

/**
 * The plans from product.config.ts with small-unit framing (D-037): price, "≈ Rp…/minggu", the
 * highlighted plan (configured, else the longest) with its saving against the next shorter one,
 * and the real payment methods. Web only: native builds never show prices (Section 6b).
 */
export function PlanCards() {
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Pakasir (D-092): the buyer picks the method here, then pays on our own /billing/pay screen.
  const [picking, setPicking] = useState<string | null>(null);
  const live = useLivePrices();
  // The price shown and charged now: the founder price while the server says it lasts.
  const plans = product.plans
    .filter((p) => !p.retired)
    .map((p) => ({ ...p, priceIdr: live[p.id]?.priceIdr ?? p.priceIdr }));
  const best = highlightedPlan(plans);
  // Store rules (Section 6b), enforced here too, whatever a product's planCard slot renders.
  if (!showsWebPrices(Platform.OS)) return null;
  const PlanSlot = slots.planCard;

  async function buy(planId: string, method?: string, retried = false) {
    if (ownCheckout && !method) {
      setMessage(null);
      return setPicking(planId);
    }
    setBusy(true);
    if (!retried) setMessage(null);
    if (!retried) track("checkout_start", { plan: planId });
    const res = await api.api.billing.checkout.$post({ json: { planId, method, ...fbIds() } });
    if (!res.ok) {
      // D-178: the provider asks to wait (a duplicate of a moment ago): say so, retry once by itself.
      const wait = res.status === 429 && !retried ? busyRetryMs(await res.json().catch(() => null)) : null;
      if (wait !== null) {
        setMessage(t("pricing.busy"));
        setTimeout(() => void buy(planId, method, true), wait);
        return;
      }
      setBusy(false);
      return setMessage(t(res.status === 503 ? "pricing.unavailable" : "pricing.error"));
    }
    openCheckout((await res.json()).redirectUrl);
  }

  const pickedPlan = picking ? plans.find((p) => p.id === picking) : undefined;
  if (pickedPlan) {
    return (
      <View className="gap-4">
        <Card>
          <CardHeader>
            <CardTitle>{t("billing.pay.choose")}</CardTitle>
            <CardDescription>{`${pickedPlan.label} · ${formatIdr(pickedPlan.priceIdr)}`}</CardDescription>
          </CardHeader>
          <View className="gap-2">
            {pakasirMethodsFor(product.payments.methods, pickedPlan.priceIdr).map((m, i) => (
              <Button
                key={m.code}
                testID={`pay-method-${m.code}`}
                variant={i === 0 ? "default" : "outline"}
                onPress={() => buy(pickedPlan.id, m.code)}
                disabled={busy}
              >
                <Text>{m.label}</Text>
              </Button>
            ))}
            <Button variant="ghost" onPress={() => setPicking(null)} disabled={busy}>
              <Text>{t("billing.pay.back")}</Text>
            </Button>
          </View>
        </Card>
        {message ? <ErrorText>{message}</ErrorText> : null}
      </View>
    );
  }

  return (
    <View className="gap-4">
      {planGroups(plans, product.pricing.tiers).map((group) => (
        <View key={group.tier ?? "plans"} className="gap-4">
          {group.label ? (
            <Text variant="h3" testID={`tier-${group.tier}`}>
              {group.label}
            </Text>
          ) : null}
          {group.plans.map((plan) => {
            const highlighted = plan.id === best?.id && plans.length > 1;
            const base = highlighted ? comparedPlan(plans, plan) : undefined;
            const saving = base ? savingVs(plan, base) : null;
            const founder = live[plan.id]?.founder ?? null;
            const bonus = bonusLine(plan.bonusMonths, { bonus: t("pricing.bonus"), months: t("pricing.months") });
            // D-152: "Diskon Tahun Baru · berlaku sampai 31 Januari" for a time-limited offer,
            // "Harga founder · 37 slot tersisa" for a buyer-limited one (both when it has both).
            const founderLabel = founder
              ? founder.kept
                ? t("pricing.founderKept")
                : [
                    founder.label ?? t("pricing.founder"),
                    founder.endsAt ? `${t("pricing.founderUntil")} ${offerEndDate(founder.endsAt, locale)}` : null,
                    founder.left !== null ? `${founder.left} ${t("pricing.founderLeft")}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
              : null;
            const normalPrice = founder ? formatIdr(product.plans.find((p) => p.id === plan.id)?.priceIdr ?? 0) : null;
            if (PlanSlot) {
              return (
                <PlanSlot
                  key={plan.id}
                  plan={{
                    id: plan.id,
                    label: plan.label,
                    note: plan.note,
                    months: plan.months,
                    bonusMonths: plan.bonusMonths,
                    tier: plan.tier,
                  }}
                  price={formatIdr(plan.priceIdr)}
                  perWeek={`≈ ${formatIdr(perWeekIdr(plan))}${t("pricing.perWeek")}`}
                  highlighted={highlighted}
                  saving={
                    saving && base
                      ? `${t("pricing.save")} ${formatIdr(saving.idr)} (${saving.percent}%) ${t("pricing.vs")} ${base.label}`
                      : null
                  }
                  bonus={bonus}
                  founder={founderLabel}
                  normalPrice={normalPrice}
                  bestLabel={t("pricing.best")}
                  buyLabel={`${t("pricing.buy")} ${formatIdr(plan.priceIdr)}`}
                  onBuy={() => void buy(plan.id)}
                  busy={busy}
                />
              );
            }
            return (
              <Card key={plan.id} className={highlighted ? "border-2 border-primary" : undefined}>
                <CardHeader>
                  <View className="flex-row flex-wrap gap-2">
                    {highlighted ? <Badge>{t("pricing.best")}</Badge> : null}
                    {founderLabel ? <Badge testID={`founder-${plan.id}`}>{founderLabel}</Badge> : null}
                    {saving && base ? (
                      <Badge className="bg-secondary text-secondary-foreground">
                        {`${t("pricing.save")} ${formatIdr(saving.idr)} (${saving.percent}%) ${t("pricing.vs")} ${base.label}`}
                      </Badge>
                    ) : null}
                  </View>
                  <CardTitle>{plan.label}</CardTitle>
                  {plan.note ? (
                    <Text variant="muted" testID={`note-${plan.id}`}>
                      {plan.note}
                    </Text>
                  ) : null}
                  {normalPrice ? (
                    <Text
                      variant="muted"
                      className="line-through"
                      accessibilityLabel={`${t("pricing.normalPrice")} ${normalPrice}`}
                    >
                      {normalPrice}
                    </Text>
                  ) : null}
                  <Text className="text-3xl font-extrabold text-foreground">{formatIdr(plan.priceIdr)}</Text>
                  {bonus ? (
                    <Text className="font-semibold text-primary" testID={`bonus-${plan.id}`}>
                      {bonus}
                    </Text>
                  ) : null}
                  <CardDescription>{`≈ ${formatIdr(perWeekIdr(plan))}${t("pricing.perWeek")}`}</CardDescription>
                </CardHeader>
                <Button variant={highlighted ? "default" : "outline"} onPress={() => buy(plan.id)} disabled={busy}>
                  <Text>{`${t("pricing.buy")} ${formatIdr(plan.priceIdr)}`}</Text>
                </Button>
              </Card>
            );
          })}
        </View>
      ))}
      <View className="gap-1">
        <Text variant="muted">{t("pricing.methods")}</Text>
        <View className="flex-row flex-wrap gap-2">
          {/* Compact (D-098): bank virtual accounts share one chip, "VA BRI · BNI · BSI". */}
          {methodChips(product.payments.methods).map((m) => (
            <View key={m} className="rounded-md border border-border px-2 py-1">
              <Text className="text-xs font-semibold text-foreground">{m}</Text>
            </View>
          ))}
        </View>
      </View>
      {message ? <ErrorText>{message}</ErrorText> : null}
    </View>
  );
}
