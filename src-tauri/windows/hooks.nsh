; Offers OpenWren as a mail app under Settings, Default apps. It only registers what OpenWren
; can open: Windows leaves the choice to the user, and the present mail app stays the default.

!define MAIL_CLASS "Software\Classes\OpenWren.mailto"
!define MAIL_CLIENT "Software\Clients\Mail\OpenWren"

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "${MAIL_CLASS}" "" "URL:MailTo Protocol"
  WriteRegStr SHCTX "${MAIL_CLASS}" "URL Protocol" ""
  WriteRegStr SHCTX "${MAIL_CLASS}\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "${MAIL_CLASS}\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""

  WriteRegStr SHCTX "${MAIL_CLIENT}" "" "OpenWren"
  WriteRegStr SHCTX "${MAIL_CLIENT}\Capabilities" "ApplicationName" "OpenWren"
  WriteRegStr SHCTX "${MAIL_CLIENT}\Capabilities" "ApplicationDescription" "A modern, open-source mail app"
  WriteRegStr SHCTX "${MAIL_CLIENT}\Capabilities" "ApplicationIcon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "${MAIL_CLIENT}\Capabilities\URLAssociations" "mailto" "OpenWren.mailto"
  WriteRegStr SHCTX "Software\RegisteredApplications" "OpenWren" "${MAIL_CLIENT}\Capabilities"
  ; SHCNE_ASSOCCHANGED: Windows reads the list of apps again.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; An update may run the old uninstaller first; the choice of default app must survive that.
  ${If} $UpdateMode <> 1
    DeleteRegValue SHCTX "Software\RegisteredApplications" "OpenWren"
    DeleteRegKey SHCTX "${MAIL_CLIENT}"
    DeleteRegKey SHCTX "${MAIL_CLASS}"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${EndIf}
!macroend
