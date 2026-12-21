import "../../global.css";
import { UiThemeProvider } from "@factory/ui";
import { PortalHost } from "@rn-primitives/portal";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ErrorBoundaryProps, ErrorBoundary as RouterErrorBoundary, Stack } from "expo-router";
import Head from "expo-router/head";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { View } from "react-native";
import product from "../../../../product.config";
import { initAnalytics } from "../core/analytics";
import { currentTouch } from "../core/attribution";
import { cleanEscapeUrl, restoreEscape } from "../core/auth/in-app";
import { uiTokens, useAppFonts } from "../core/design";
import { I18nProvider } from "../core/i18n";
import { initMarketing } from "../core/marketing";
import { MarketingBanner } from "../core/marketing-banner";
import { captureError, initMonitoring } from "../core/monitoring";
import { initPwa } from "../core/pwa/install";
import { darkModeEnabled, useRestoreTheme, useThemePreference } from "../core/theme";
import { variants } from "../features/theme";

/** Expo Router's error screen, plus a report: render errors are caught here, not by window.onerror. */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  useEffect(() => captureError(props.error), [props.error]);
  return <RouterErrorBoundary {...props} />;
}

export default function RootLayout() {
  const [queryClient] = useState(() => new QueryClient());
  // First-touch attribution from this visit's URL. During the first render, before child
  // layouts (whose effects run first) can redirect and drop the query string.
  // Opened by sign-in's in-app browser escape (D-121): take over that browser's anonId and quiz first.
  useState(restoreEscape);
  useState(currentTouch);
  // Installable app (D-080): hold the browser's install event, note opens from the home screen.
  useState(initPwa);
  useRestoreTheme();
  useEffect(() => {
    void initMonitoring();
    void initAnalytics();
    void initMarketing();
  }, []);
  const { colorScheme } = useThemePreference();
  const fontsReady = useAppFonts();
  // The router is up once the fonts are: only then does the address bar stay as set (D-121).
  useEffect(() => {
    if (fontsReady) setTimeout(cleanEscapeUrl, 0);
  }, [fontsReady]);
  if (!fontsReady) return <View className="flex-1 bg-background" />;
  return (
    <UiThemeProvider tokens={uiTokens} variants={variants}>
      <I18nProvider>
        <QueryClientProvider client={queryClient}>
          <Head>
            {/* D-171: the search title and description when the product sets them. */}
            <title>{product.seo?.title ?? product.name}</title>
            <meta name="description" content={product.seo?.description ?? product.tagline} />
            {/* Light-only product (D-076): form controls and scrollbars stay light too. */}
            {darkModeEnabled ? null : <meta name="color-scheme" content="light" />}
          </Head>
          <View className="flex-1 bg-background">
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "transparent" } }} />
            <MarketingBanner />
          </View>
          <StatusBar style={colorScheme === "dark" ? "light" : "dark"} />
          <PortalHost />
        </QueryClientProvider>
      </I18nProvider>
    </UiThemeProvider>
  );
}
