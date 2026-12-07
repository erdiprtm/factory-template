import { cn, Text } from "@factory/ui";
import { usePathname, useRouter } from "expo-router";
import { useColorScheme } from "nativewind";
import { Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import product from "../../../../../product.config";
import { productTabs } from "../../features/nav";
import { slots } from "../../features/slots";
import { useMe } from "../auth/use-me";
import { type MessageKey, useI18n } from "../i18n";
import {
  isActiveTab,
  type NavPlacement,
  type NavTab,
  navPlacement,
  navTabs,
  navTestId,
  splitForCenter,
  withCoreIcons,
} from "./tabs";

export { DESKTOP, WIDE } from "./tabs";

function useTabs(): NavTab<MessageKey>[] {
  const me = useMe();
  return withCoreIcons(
    navTabs<MessageKey>(productTabs, {
      isAdmin: Boolean(me.data?.isAdmin),
      home: "nav.home",
      account: "nav.account",
      admin: "nav.admin",
      adminTab: product.nav.adminTab,
    }),
    slots.coreTabIcons ?? {},
  );
}

/** Theme colors for slots that draw icons (native SVG can't read CSS variables). */
function useNavColors() {
  return product.brand.tokens.colors[useColorScheme().colorScheme === "dark" ? "dark" : "light"];
}

/** Top bar: the product name and its tabs as links (wide web). */
export function TopNav() {
  const { t } = useI18n();
  const router = useRouter();
  const path = usePathname();
  const colors = useNavColors();
  const Center = slots.centerAction;
  return (
    <View role="navigation" className="w-full flex-row items-center justify-between border-b border-border px-4 py-2">
      <Text className="text-base font-bold text-foreground">{product.name}</Text>
      <View className="flex-row">
        {useTabs().map((tab) => {
          const active = isActiveTab(path, tab.href);
          return (
            <Pressable
              key={tab.href}
              testID={navTestId(tab.href)}
              role="link"
              accessibilityState={{ selected: active }}
              onPress={() => router.push(tab.href as never)}
              className="min-h-11 justify-center px-3"
            >
              <Text className={active ? "font-semibold text-foreground" : "text-muted-foreground"}>{t(tab.label)}</Text>
            </Pressable>
          );
        })}
        {/* The product's center action (D-111), after the links on wide screens. */}
        {Center ? <Center placement="top" colors={colors} /> : null}
      </View>
    </View>
  );
}

/** Bottom tab bar (phones, native): icon above label, 44 px+ targets, above the home indicator. */
export function BottomNav() {
  const { t } = useI18n();
  const router = useRouter();
  const path = usePathname();
  const insets = useSafeAreaInsets();
  // Icons need real colors (native SVG can't read CSS variables): the theme tokens themselves.
  const colors = useNavColors();
  const TabItem = slots.tabItem;
  const Center = slots.centerAction;
  const tabs = useTabs();
  // With a center action (D-111) the tabs split around it; without, one row as before.
  const [left, right] = Center ? splitForCenter(tabs) : [tabs, []];
  const renderTab = (tab: NavTab<MessageKey>) => {
    const active = isActiveTab(path, tab.href);
    const Icon = tab.icon;
    return (
      <Pressable
        key={tab.href}
        testID={navTestId(tab.href)}
        role="tab"
        accessibilityState={{ selected: active }}
        onPress={() => router.push(tab.href as never)}
        className="min-h-14 flex-1 items-center justify-center gap-0.5 pt-1.5"
      >
        {TabItem ? (
          <TabItem label={t(tab.label)} active={active} Icon={Icon} colors={colors} />
        ) : (
          <>
            {Icon ? <Icon size={22} color={active ? colors.primary : colors.mutedForeground} /> : null}
            <Text className={`text-xs ${active ? "font-semibold text-link" : "text-muted-foreground"}`}>
              {t(tab.label)}
            </Text>
          </>
        )}
      </Pressable>
    );
  };
  return (
    <View
      role="tablist"
      className={cn("w-full flex-row border-t border-border bg-card", slots.tabBarClassName)}
      style={{ paddingBottom: Math.max(insets.bottom, 4) }}
    >
      {left.map(renderTab)}
      {Center ? (
        <View testID="nav-center" className="flex-1 items-center justify-center">
          <Center placement="bottom" colors={colors} />
        </View>
      ) : null}
      {right.map(renderTab)}
    </View>
  );
}

/**
 * Left sidebar on desktop web (D-144, nav.desktop "side"): the product name, then the tabs as links
 * with their icons, the center action, and the product's footer slot (streak, avatar) at the bottom.
 */
export function SideNav() {
  const { t } = useI18n();
  const router = useRouter();
  const path = usePathname();
  const colors = useNavColors();
  const Center = slots.centerAction;
  const Footer = slots.sideNavFooter;
  return (
    <View role="navigation" testID="nav-side" className="w-60 border-r border-border bg-card px-3 py-5">
      <Text className="px-3 pb-5 text-lg font-bold text-foreground">{product.name}</Text>
      <View className="gap-1">
        {useTabs().map((tab) => {
          const active = isActiveTab(path, tab.href);
          const Icon = tab.icon;
          return (
            <Pressable
              key={tab.href}
              testID={navTestId(tab.href)}
              role="link"
              accessibilityState={{ selected: active }}
              onPress={() => router.push(tab.href as never)}
              className={cn("min-h-11 flex-row items-center gap-3 rounded-lg px-3", active && "bg-muted")}
            >
              {Icon ? <Icon size={20} color={active ? colors.primary : colors.mutedForeground} /> : null}
              <Text className={active ? "font-semibold text-foreground" : "text-muted-foreground"}>{t(tab.label)}</Text>
            </Pressable>
          );
        })}
      </View>
      {Center ? (
        <View className="pt-4">
          <Center placement="side" colors={colors} />
        </View>
      ) : null}
      {Footer ? (
        <View className="mt-auto pt-4">
          <Footer colors={colors} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * The signed-in shell's navigation (D-048, D-144). Without product tabs it's the template's top bar
 * everywhere. With them: bottom tabs on phones and native, the top bar on wide web, and the sidebar
 * from 1024 px when the product sets nav.desktop "side".
 */
export function useNavPlacement(): NavPlacement {
  const { width } = useWindowDimensions();
  return navPlacement(width, productTabs.length > 0, product.nav.desktop);
}
