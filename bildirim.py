"""macOS bildirimleri: EB Terminal adına gönderilir, "Göster"e basınca EB Terminal açılır.

osascript ile gönderilen bildirim macOS'a göre Betik Düzenleyici'nindir ve tıklanınca onu açar; bu yüzden
paketlenmiş uygulamada kullanılmaz. UNUserNotificationCenter yalnızca gerçek bir .app içinde çalışır
(python app.py ile çağrılırsa süreç çöker).
"""

import threading
import uuid
from typing import Callable

import objc
import UserNotifications as UN
from Foundation import NSObject

_delegate = None  # merkez temsilciyi sahiplenmez; referans tutulmazsa tıklamalar kaybolur


class _Delegate(NSObject):
    # protocols=[...] eklenmemeli: PyObjC o zaman "done" bloğunun türünü bilmez ve tıklanınca uygulama çöker

    def userNotificationCenter_willPresentNotification_withCompletionHandler_(self, _center, _notification, done):
        # Uygulama öndeyken de bildirim görünsün
        done(UN.UNNotificationPresentationOptionBanner | UN.UNNotificationPresentationOptionList
             | UN.UNNotificationPresentationOptionSound)

    def userNotificationCenter_didReceiveNotificationResponse_withCompletionHandler_(self, _center, response, done):
        try:
            if response.actionIdentifier() == UN.UNNotificationDefaultActionIdentifier:
                page = str(response.notification().request().content().userInfo().get("page") or "")
                # Ana iş parçacığını bekletmemek için ayrı iş parçacığında (pencere işlemleri onu kullanır)
                threading.Thread(target=self.on_click, args=(page,), daemon=True).start()
        finally:
            done()


def setup(on_click: Callable[[str], None]) -> None:
    """Pencere açılmadan önce çağrılır; uygulama kapalıyken tıklanan bildirim de böylece yakalanır."""
    global _delegate
    _delegate = _Delegate.alloc().init()
    _delegate.on_click = on_click
    UN.UNUserNotificationCenter.currentNotificationCenter().setDelegate_(_delegate)


def ask_permission() -> None:
    """İzin penceresini macOS yalnızca ilk seferde gösterir."""
    def done(granted, error):
        print(f"[bilgi] Bildirim izni: {'var' if granted else 'yok'}{f' ({error})' if error else ''}", flush=True)

    UN.UNUserNotificationCenter.currentNotificationCenter().requestAuthorizationWithOptions_completionHandler_(
        UN.UNAuthorizationOptionAlert | UN.UNAuthorizationOptionSound, done)


def send(title: str, text: str, page: str) -> None:
    def done(error):
        if error:
            print(f"[uyari] Bildirim gönderilemedi: {error}", flush=True)

    with objc.autorelease_pool():
        content = UN.UNMutableNotificationContent.alloc().init()
        content.setTitle_(title)
        content.setBody_(text)
        content.setSound_(UN.UNNotificationSound.defaultSound())
        content.setUserInfo_({"page": page})
        req = UN.UNNotificationRequest.requestWithIdentifier_content_trigger_(uuid.uuid4().hex, content, None)
        UN.UNUserNotificationCenter.currentNotificationCenter().addNotificationRequest_withCompletionHandler_(req, done)
