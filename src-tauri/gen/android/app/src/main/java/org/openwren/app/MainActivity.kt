package org.openwren.app

import android.content.Intent
import android.os.Bundle
import android.view.View
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    MailCheck.startWindow(this) { super.onCreate(savedInstanceState) }
    // Not when Android restores the app: that notification was opened before.
    if (savedInstanceState == null) openMail(intent)
    // Android draws apps under the status bar, the gesture bar and the keyboard. The page keeps
    // clear of all three; PhonePlugin.setBars colours the strips that this leaves.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { view, insets ->
      val taken = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      view.setPadding(taken.left, taken.top, taken.right, taken.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    openMail(intent)
  }

  override fun onStart() {
    super.onStart()
    MailCheck.dismissAll(this)
  }

  /** The app was opened by tapping a notification, not from the list of recent apps. */
  private fun openMail(intent: Intent) {
    val again = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    if (!again && intent.action?.startsWith(MailCheck.OPEN_MAIL) == true) MailCheck.opened(intent.getLongExtra(MailCheck.MESSAGE, 0))
  }
}
