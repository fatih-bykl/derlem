// Derlem yapılandırması.
// Bu değerler gizli değildir (tarayıcıda çalışan PKCE / token akışı istemci sırrı kullanmaz).
window.DERLEM_CONFIG = {
  // https://developer.spotify.com/dashboard → uygulama oluştur → Client ID
  spotifyClientId: "",

  // Google Cloud Console → OAuth 2.0 Client ID (Web application).
  // Boş bırakılırsa YouTube'a aktarma özelliği gizlenir.
  googleClientId: "",

  // Boş bırakılırsa sayfanın kendi adresi kullanılır, örn. https://www.internetsihirbazi.com/derlem/
  // Spotify panelinde Redirect URI olarak birebir aynı adresi kaydedin.
  redirectUri: "",
};
