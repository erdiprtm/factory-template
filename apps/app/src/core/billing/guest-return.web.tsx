import { Button, Loading, Screen, Text } from "@factory/ui";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { api } from "../api";
import { apiBaseUrl, fetchCredentials } from "../api-base";
import { useI18n } from "../i18n";
import { showsWebPrices } from "./web-prices";

// /beli/selesai?paymentId&k&next (D-154): back from the provider after buying a plan without an
// account. Polls until paid, then asks the server for a session (only this browser can: it holds
// the checkout's HttpOnly cookie) and goes on to `next`. An email that already has an account
// signs in as usual; the plan is already on it.

const POLL_MS = 3000;
const POLL_FOR_MS = 3 * 60_000;
/** Same rule as the server: a path in this app, never another site. */
const safeNext = (next: string | undefined) => (next && /^\/(?![/\\])/.test(next) ? next : "/");

type State = "checking" | "slow" | "failed" | "email" | "badLink";

export function GuestReturnScreen() {
  const { t } = useI18n();
  const { paymentId, k, next } = useLocalSearchParams<{ paymentId?: string; k?: string; next?: string }>();
  const [state, setState] = useState<State>(paymentId && k ? "checking" : "badLink");
  const [email, setEmail] = useState("");
  const started = useRef(Date.now());

  useEffect(() => {
    if (!paymentId || !k) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const res = await api.api.plans["guest-status"].$get({ query: { paymentId, k } }).catch(() => null);
      if (stop) return;
      if (res?.status === 404) return setState("badLink");
      const body = res?.ok ? await res.json() : null;
      if (body && body.status !== "pending" && body.status !== "paid") return setState("failed");
      if (body?.status === "paid") {
        setEmail(body.email);
        // Plain fetch: better-auth's client stays out of public routes' bundles (D-059).
        const claim = await fetch(`${apiBaseUrl()}/api/auth/guest-checkout/claim`, {
          method: "POST",
          credentials: fetchCredentials,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ paymentId }),
        }).catch(() => null);
        const data = claim?.ok ? ((await claim.json()) as { signIn: "done" | "email" | "pending" }) : null;
        if (stop) return;
        // A full load, so every screen starts from the new session.
        if (data?.signIn === "done") return window.location.replace(safeNext(next));
        // An account had the email, already claimed (a reload), or not this browser: sign in as usual.
        return setState("email");
      }
      if (Date.now() - started.current > POLL_FOR_MS) return setState("slow");
      timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [paymentId, k, next]);

  if (!showsWebPrices(Platform.OS)) return <Redirect href="/" />;
  if (state === "checking") return <Loading label={t("digital.thanks.checking")} />;
  return (
    <Screen className="max-w-xl">
      <View className="gap-4">
        {state === "email" ? (
          <>
            <Text variant="h1" role="heading">
              {t("digital.thanks.paid")}
            </Text>
            {email ? <Text variant="lead">{`${t("guestPlan.signInAs")} ${email}`}</Text> : null}
            <Button onPress={() => router.replace("/sign-in")}>{t("guestPlan.signIn")}</Button>
          </>
        ) : (
          <Text variant="lead">
            {state === "slow"
              ? t("digital.thanks.slow")
              : state === "failed"
                ? t("digital.thanks.failed")
                : t("guestPlan.badLink")}
          </Text>
        )}
      </View>
    </Screen>
  );
}
