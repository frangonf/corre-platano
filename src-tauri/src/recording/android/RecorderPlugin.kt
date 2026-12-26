package com.frangonf.correplatano

import android.Manifest.permission.*
import android.app.Activity
import android.app.NotificationManager
import android.os.Build
import app.tauri.annotation.Command
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@TauriPlugin(permissions=[
    Permission(strings=[ACCESS_COARSE_LOCATION, ACCESS_FINE_LOCATION], alias="position"),
    Permission(strings=[POST_NOTIFICATIONS], alias="notice"),
    Permission(strings=[BLUETOOTH_CONNECT], alias="strap")
])
class RecorderPlugin(private val activity: Activity): Plugin(activity) {
    // Ask only from an explicit start or a user-initiated service recovery.
    @Command
    fun control(invoke: Invoke) {
        val action = invoke.getArgs().getString("action")
        if (action == "devices" && Build.VERSION.SDK_INT >= 31 && activity.checkSelfPermission(BLUETOOTH_CONNECT) != 0) {
            requestPermissionForAlias("strap",invoke,"checkBluetooth")
        } else if (action != "start" && action != "resume") {
            RecordingService.execute(activity,invoke)
        } else if (activity.checkSelfPermission(ACCESS_FINE_LOCATION) != 0) {
            requestPermissionForAlias("position",invoke,"checkLocation")
        } else checkLocation(invoke)
    }

    @PermissionCallback
    fun checkBluetooth(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= 31 && activity.checkSelfPermission(BLUETOOTH_CONNECT) != 0) {
            invoke.reject("bluetooth")
        } else RecordingService.execute(activity,invoke)
    }

    @PermissionCallback
    fun checkLocation(invoke: Invoke) {
        if (activity.checkSelfPermission(ACCESS_FINE_LOCATION) != 0) {
            invoke.reject("location")
        } else if (Build.VERSION.SDK_INT >= 33 && activity.checkSelfPermission(POST_NOTIFICATIONS) != 0) {
            requestPermissionForAlias("notice",invoke,"checkNotification")
        } else checkNotification(invoke)
    }

    @PermissionCallback
    fun checkNotification(invoke: Invoke) {
        if (activity.getSystemService(NotificationManager::class.java)?.areNotificationsEnabled() != true) {
            invoke.reject("notifications")
        } else RecordingService.execute(activity,invoke)
    }
}
