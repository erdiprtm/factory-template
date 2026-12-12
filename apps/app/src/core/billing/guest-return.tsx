import { Redirect } from "expo-router";

// D-154: buying a plan before signing in is a web checkout; native never shows web prices.
export const GuestReturnScreen = () => <Redirect href="/" />;
