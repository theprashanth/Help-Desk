package com.helpdesk.sdk

import android.content.Context
import android.os.Build

/** What the SDK tells the help desk about this device (shown on the contact in the dashboard). */
internal data class DeviceInfo(val os: String, val model: String, val appVersion: String, val sdkVersion: String, val appName: String, val appHost: String) {
    companion object {
        fun from(context: Context): DeviceInfo {
            val pm = context.packageManager
            val pkg = context.packageName
            val info = try { pm.getPackageInfo(pkg, 0) } catch (_: Exception) { null }
            @Suppress("DEPRECATION")
            val code = info?.let { if (Build.VERSION.SDK_INT >= 28) it.longVersionCode else it.versionCode.toLong() }
            val label = try { pm.getApplicationLabel(context.applicationInfo).toString() } catch (_: Exception) { "Android app" }
            val emulator = Build.FINGERPRINT.contains("generic") || Build.MODEL.contains("sdk_gphone") || Build.HARDWARE.contains("ranchu")
            return DeviceInfo(
                os = "Android ${Build.VERSION.RELEASE}",
                model = "${Build.MANUFACTURER} ${Build.MODEL}".trim() + if (emulator) " (Emulator)" else "",
                appVersion = listOfNotNull(info?.versionName, code?.let { "($it)" }).joinToString(" ").ifEmpty { "?" },
                sdkVersion = "android ${BuildConfig.SDK_VERSION}",
                appName = label,
                appHost = pkg,
            )
        }
    }
}
