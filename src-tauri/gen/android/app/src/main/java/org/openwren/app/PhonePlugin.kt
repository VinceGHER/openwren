package org.openwren.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.app.NotificationManager
import android.os.Build
import android.provider.Settings
import android.provider.OpenableColumns
import android.view.View
import android.webkit.MimeTypeMap
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class BarsArgs {
  lateinit var color: String
  var dark: Boolean = false
}

@InvokeArg
class PathArgs {
  lateinit var path: String
}

@InvokeArg
class DocumentArgs {
  lateinit var uri: String
  var write: Boolean = false
}

/** What the engine needs from Android itself. Its other half is src/phone.rs. */
@TauriPlugin
class PhonePlugin(private val activity: Activity) : Plugin(activity) {
  /** Gives the strips behind the system bars the page's colour, and their icons one that shows on it. */
  @Command
  fun setBars(invoke: Invoke) {
    val args = invoke.parseArgs(BarsArgs::class.java)
    activity.runOnUiThread {
      try {
        activity.findViewById<View>(android.R.id.content).setBackgroundColor(Color.parseColor(args.color))
        WindowCompat.getInsetsController(activity.window, activity.window.decorView).apply {
          isAppearanceLightStatusBars = !args.dark
          isAppearanceLightNavigationBars = !args.dark
        }
        invoke.resolve()
      } catch (e: Exception) {
        invoke.reject(e.message)
      }
    }
  }

  /** Back with nothing left to close: to the home screen, with OpenWren still running. */
  @Command
  fun leave(invoke: Invoke) {
    activity.runOnUiThread {
      activity.moveTaskToBack(true)
      invoke.resolve()
    }
  }

  /** Whether Android lets notifications of new mail through: the permission, and the switch for this kind. */
  @Command
  fun notificationsAllowed(invoke: Invoke) {
    val manager = NotificationManagerCompat.from(activity)
    val channel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) manager.getNotificationChannel(MailCheck.CHANNEL) else null
    val off = channel != null && channel.importance == NotificationManager.IMPORTANCE_NONE
    invoke.resolve(JSObject().apply { put("allowed", manager.areNotificationsEnabled() && !off) })
  }

  @Command
  fun openNotificationSettings(invoke: Invoke) {
    val page =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
      else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", activity.packageName, null))
    activity.startActivity(page)
    invoke.resolve()
  }

  /** Opens one of our own private files in another app, which may read that file only. */
  @Command
  fun openFile(invoke: Invoke) {
    try {
      val file = File(invoke.parseArgs(PathArgs::class.java).path)
      val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
      val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "*/*"
      activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
      invoke.resolve()
    } catch (e: ActivityNotFoundException) {
      invoke.reject("no app is installed for it")
    } catch (e: Exception) {
      invoke.reject(e.message)
    }
  }

  /**
   * A document chosen in Android's file picker has an address, not a path. Returns its name and
   * an open file descriptor, which the engine owns and closes.
   */
  @Command
  fun openDocument(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(DocumentArgs::class.java)
      val uri = Uri.parse(args.uri)
      val name = activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
      }
      val opened = activity.contentResolver.openFileDescriptor(uri, if (args.write) "wt" else "r")
      if (opened == null) return invoke.reject("the file could not be opened")
      invoke.resolve(JSObject().apply {
        put("fd", opened.detachFd())
        put("name", name ?: "file")
      })
    } catch (e: Exception) {
      invoke.reject(e.message)
    }
  }
}
