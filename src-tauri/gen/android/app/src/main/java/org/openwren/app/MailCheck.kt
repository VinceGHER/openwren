package org.openwren.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import org.json.JSONArray
import org.json.JSONObject

/** New mail: its notifications, and the check for it while OpenWren is closed. Its other half is src/android_mail.rs. */
object MailCheck {
  const val OPEN_MAIL = "org.openwren.app.OPEN_MAIL"
  const val MESSAGE = "message"
  const val CHANNEL = "mail"
  private const val GROUPED = "grouped"
  private const val TAG = "mail"
  private const val JOB = 1
  /** More messages than this at once get one notification together. */
  private const val EACH = 5
  /** The shortest time Android allows. */
  private const val EVERY_MS = 15 * 60 * 1000L

  init {
    System.loadLibrary("openwren_lib")
  }

  /** True once the window's framework has set itself up in this process. */
  private var windowStarted = false

  @JvmStatic private external fun prepare(context: Context, alone: Boolean): Boolean
  @JvmStatic private external fun run(data: String)
  @JvmStatic external fun stop()
  @JvmStatic external fun opened(id: Long)

  /** Start the window's framework with `create`. A check that is just being prepared is waited for. */
  @Synchronized
  fun startWindow(context: Context, create: () -> Unit) {
    prepare(context.applicationContext, false)
    create()
    windowStarted = true
  }

  @Synchronized
  private fun ready(context: Context) = prepare(context.applicationContext, !windowStarted)

  /** Look for new mail, and return once that is done. Not on the main thread. */
  fun check(context: Context) {
    if (ready(context)) run(context.applicationInfo.dataDir)
  }

  fun onScreen() = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)

  private fun manager(context: Context) = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  private fun addChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    manager(context).createNotificationChannel(NotificationChannel(CHANNEL, "New mail", NotificationManager.IMPORTANCE_DEFAULT))
    // Made by the notification plugin, which does not show anything on Android.
    manager(context).deleteNotificationChannel("default")
  }

  // ----- called by the engine -----

  /** A notification for each message in `json`, a list of {id, from, subject} with the newest first. */
  @JvmStatic
  fun show(context: Context, json: String) {
    if (onScreen()) return
    val to = NotificationManagerCompat.from(context)
    if (!to.areNotificationsEnabled()) return
    addChannel(context)
    val mail = listed(json)
    if (mail.size > EACH) return showGroup(context, json)
    // Oldest first, so the newest ends up on top.
    for (m in mail.reversed()) {
      val id = m.getLong("id")
      notify(context, id.toInt(), base(context, id).setContentTitle(m.getString("from")).setContentText(text(m)).build())
    }
  }

  /** One notification for all of `json`, in place of an earlier one. That one's sound is not repeated. */
  @JvmStatic
  fun showGroup(context: Context, json: String) {
    if (onScreen()) return
    val mail = listed(json)
    val style = NotificationCompat.InboxStyle()
    mail.take(EACH).forEach { style.addLine("${it.getString("from")}  ${text(it)}") }
    val senders = mail.map { it.getString("from") }.distinct().take(3).joinToString(", ")
    val title = if (mail.size == 1) "1 new message" else "${mail.size} new messages"
    val ids = Bundle().apply { putLongArray(GROUPED, mail.map { it.getLong("id") }.toLongArray()) }
    notify(context, 0, base(context, 0).setContentTitle(title).setContentText(senders).setStyle(style).setNumber(mail.size).addExtras(ids).build())
  }

  private fun listed(json: String) = JSONArray(json).let { list -> List(list.length()) { list.getJSONObject(it) } }

  private fun text(m: JSONObject) = m.getString("subject").ifBlank { "(no subject)" }

  private fun notify(context: Context, id: Int, notification: Notification) {
    try {
      NotificationManagerCompat.from(context).notify(TAG, id, notification)
    } catch (_: SecurityException) {
      // The permission was taken away just now.
    }
  }

  private fun base(context: Context, id: Long): NotificationCompat.Builder {
    // The action makes one PendingIntent differ from the next: extras do not count for that.
    val open = Intent(context, MainActivity::class.java).setAction("$OPEN_MAIL.$id").putExtra(MESSAGE, id)
    val tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    return NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.ic_notification)
      .setColor(ContextCompat.getColor(context, R.color.logo))
      .setCategory(NotificationCompat.CATEGORY_EMAIL)
      // On a locked screen that hides private content, only that there is new mail.
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setContentIntent(tap)
      .setAutoCancel(true)
      .setOnlyAlertOnce(true)
  }

  /** The messages that have a notification of their own now. */
  @JvmStatic
  fun shown(context: Context): LongArray =
    manager(context).activeNotifications.filter { it.tag == TAG && it.id != 0 }.map { it.id.toLong() }.toLongArray()

  /** The messages in the notification that stands for many. */
  @JvmStatic
  fun grouped(context: Context): LongArray =
    manager(context).activeNotifications.find { it.tag == TAG && it.id == 0 }?.notification?.extras?.getLongArray(GROUPED) ?: LongArray(0)

  @JvmStatic
  fun dismiss(context: Context, id: Long) = NotificationManagerCompat.from(context).cancel(TAG, id.toInt())

  /** Check about every 15 minutes while there is a network, also after the phone restarts. */
  @JvmStatic
  fun schedule(context: Context, on: Boolean) {
    addChannel(context)
    val jobs = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
    if (!on) return jobs.cancel(JOB)
    // Scheduling again would start the 15 minutes anew.
    if (jobs.allPendingJobs.any { it.id == JOB }) return
    jobs.schedule(
      JobInfo.Builder(JOB, ComponentName(context, MailCheckService::class.java))
        .setPeriodic(EVERY_MS)
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setPersisted(true)
        .build()
    )
  }

  /** OpenWren is on screen: the mail itself is in front of the user now. */
  fun dismissAll(context: Context) {
    val shown = manager(context).activeNotifications.filter { it.tag == TAG }
    shown.forEach { NotificationManagerCompat.from(context).cancel(TAG, it.id) }
  }
}

/** Started by Android when a check is due. */
class MailCheckService : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    if (MailCheck.onScreen()) return false
    Thread {
      MailCheck.check(applicationContext)
      jobFinished(params, false)
    }.start()
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean {
    MailCheck.stop()
    return false // the next one comes by itself
  }
}
