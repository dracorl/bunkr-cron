// incremental-scraper.js
import mongoose from "mongoose";
import axios from "axios";
import { load } from "cheerio";
import cron from "node-cron";
import Album from "./models/Album.js";

// MongoDB bağlantısı
const MONGODB_URI =
  "mongodb://engin:%5DdU%C2%A3N16pwO%29dk%5E.Kz1%5E%5EEi4%23%3D@152.70.28.202:27017/bunkr_scraper?authSource=admin";

// Configuration
const config = {
  baseURL: "https://bunkr-albums.io/",
  delayBetweenRequests: 2000,
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
};

class IncrementalScraper {
  constructor() {
    this.newAlbumsCount = 0;
  }

  async connectDB() {
    try {
      await mongoose.connect(MONGODB_URI);
      console.log("✅ MongoDB bağlantısı başarılı");
    } catch (error) {
      console.error("❌ MongoDB bağlantı hatası:", error);
      throw error;
    }
  }

  // Sayfadan albümleri çek
  async scrapePage(pageNumber) {
    try {
      const url = `${config.baseURL}?search=&page=${pageNumber}`;
      console.log(`🔍 Sayfa ${pageNumber} taranıyor: ${url}`);

      const response = await axios.get(url, {
        timeout: 30000,
        headers: {
          "User-Agent": config.userAgent,
        },
      });

      const $ = load(response.data);
      const albums = [];

      const list = $(
        "body > div > main > div.grid.auto-rows-max.gap-1\\.5 > *"
      );

      list.each((i, element) => {
        try {
          const $element = $(element);
          const name = $element.find("div > p.text-subs").text().trim();
          const files = $element
            .find("div > p.text-xs")
            .text()
            .trim()
            .split(" ")[0];
          const link = $element.find("div > a").attr("href");

          if (name && link) {
            albums.push({
              name,
              files,
              link: link.startsWith("http") ? link : `${config.baseURL}${link}`,
              scrapedAt: new Date(),
              state: false,
            });
          }
        } catch (error) {
          console.error(`Albüm işleme hatası:`, error);
        }
      });

      return albums;
    } catch (error) {
      console.error(`❌ Sayfa ${pageNumber} taranamadı:`, error.message);
      return [];
    }
  }

  // Albümü veritabanına ekle (sadece yeni ise)
  async addAlbumIfNew(albumData) {
    try {
      // Bu link zaten var mı kontrol et
      const existingAlbum = await Album.findOne({ link: albumData.link });

      if (existingAlbum) {
        console.log(`⏭️  Zaten var: ${albumData.name}`);
        return false; // Zaten var
      }

      // Yeni albümü ekle
      const newAlbum = new Album(albumData);
      await newAlbum.save();

      console.log(
        `✅ Yeni albüm eklendi: ${albumData.name} (${albumData.files} dosya)`
      );
      this.newAlbumsCount++;
      return true;
    } catch (error) {
      if (error.code === 11000) {
        // Duplicate key error
        console.log(`⏭️  Zaten var (duplicate): ${albumData.name}`);
        return false;
      }
      console.error(`❌ Albüm ekleme hatası:`, error.message);
      return false;
    }
  }

  // Tüm yeni albümleri kontrol et
  async checkForNewAlbums() {
    console.log("\n🕒 Yeni albümler kontrol ediliyor...");
    this.newAlbumsCount = 0;

    let page = 1;
    let shouldContinue = true;

    while (shouldContinue) {
      const albums = await this.scrapePage(page);

      if (albums.length === 0) {
        console.log(`📭 Sayfa ${page}'de albüm bulunamadı, duruyorum.`);
        break;
      }

      let newAlbumsInThisPage = 0;

      // Bu sayfadaki tüm albümleri kontrol et
      for (const album of albums) {
        const isNew = await this.addAlbumIfNew(album);
        if (isNew) {
          newAlbumsInThisPage++;
        }

        // Küçük bir bekleme (rate limiting)
        await this.delay(100);
      }

      console.log(`📄 Sayfa ${page}: ${newAlbumsInThisPage} yeni albüm`);

      // Eğer bu sayfada 15 yeni albüm varsa, bir sonraki sayfaya geç
      if (newAlbumsInThisPage === 15) {
        console.log(
          `➡️  Sayfa ${page} tamamen yeni, sonraki sayfaya geçiliyor...`
        );
        page++;
        await this.delay(config.delayBetweenRequests);
      } else {
        console.log(`🛑 Sayfa ${page}'de eski albümler var, duruyorum.`);
        shouldContinue = false;
      }
    }

    console.log(`🎉 Toplam ${this.newAlbumsCount} yeni albüm eklendi!`);
  }

  async delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // Programı başlat
  async start() {
    try {
      await this.connectDB();

      console.log("🚀 Incremental Scraper başlatıldı!");
      console.log("⏰ Her dakika yeni albümler kontrol edilecek...");

      // İlk çalıştırmayı hemen yap
      await this.checkForNewAlbums();

      // Her dakika çalışacak cron job
      cron.schedule("* * * * *", async () => {
        console.log("\n⏰ Zamanlayıcı tetiklendi...");
        await this.checkForNewAlbums();
      });
    } catch (error) {
      console.error("❌ Program başlatma hatası:", error);
      process.exit(1);
    }
  }
}

// Programı başlat
const scraper = new IncrementalScraper();
scraper.start();

// Graceful shutdown
process.on("SIGINT", async () => {
  console.log("\n🛑 Program durduruluyor...");
  await mongoose.connection.close();
  process.exit(0);
});
