self.addEventListener('push', (event) => {
  self.registration.showNotification('SAI Auth', {
    body: event.data.json().notification.body,
  })

  self.clients.matchAll().then((clientList) => {
    for (const client of clientList) {
      client.postMessage(event.data.json().notification)
    }
  })
})
