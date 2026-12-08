import { registerAndroidCallKeepEvents } from "./data/android-incoming-calls";
import { registerAndroidPushListener } from "./data/push-notifications";

registerAndroidCallKeepEvents();
registerAndroidPushListener();
