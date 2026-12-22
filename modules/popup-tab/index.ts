import { requireOptionalNativeModule } from "expo";

type PopupTabModule = {
  // Opens the URL in a Chrome Custom Tab that covers heightRatio of the screen.
  // Resolves when the tab closes.
  open(url: string, heightRatio: number): Promise<void>;
  close(): Promise<void>;
  // Waits even while the tab is in front, when setTimeout does not run.
  wait(ms: number): Promise<void>;
};

// Android development build only. null on iOS and in Expo Go.
export const PopupTab = requireOptionalNativeModule<PopupTabModule>("PopupTab");
