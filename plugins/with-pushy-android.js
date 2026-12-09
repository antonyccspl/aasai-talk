const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

// Pushy keeps its call-alert socket alive as a foreground service. On Android
// 14+ the SDK starts it with FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING, which
// the app must declare on the service and as a permission. Without both,
// Android throws inside the SDK and the app closes right after sign-in.
module.exports = function withPushyAndroid(config) {
  config = AndroidConfig.Permissions.withPermissions(config, [
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING",
  ]);
  return withAndroidManifest(config, (value) => {
    const application = value.modResults.manifest.application?.[0];
    if (!application)
      throw new Error("Android application entry is missing from the manifest");
    if (!Array.isArray(application.service)) application.service = [];
    const name = "me.pushy.sdk.services.PushySocketService";
    let service = application.service.find((item) => item.$["android:name"] === name);
    if (!service) {
      service = { $: { "android:name": name } };
      application.service.push(service);
    }
    service.$["android:stopWithTask"] = "false";
    service.$["android:foregroundServiceType"] = "remoteMessaging";
    return value;
  });
};
