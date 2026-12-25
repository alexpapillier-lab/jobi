// GENEROVÁNO – needituj. Zdroj: docs/api/openapi.yaml
// Přegeneruj přes: npm run api:spec
export const POPIS = {
  "openapi": "3.1.0",
  "info": {
    "title": "Jobi – veřejné API servisu",
    "version": "1.3.0",
    "license": {
      "name": "Proprietární – součást aplikace jobi"
    },
    "description": "Ceník oprav a sklad servisu pro použití na vlastním webu.\n\nČtení je veřejné a bez tokenu – token v JavaScriptu na stránce stejně\nnení tajemství a rozbíjel by cachování. Servis se identifikuje slugem\nv parametru `service`.\n\nZápis token vyžaduje (`Authorization: Bearer jobi_…`).\n\nObjednávky oprav z webu (`/orders`) taky – token se scope `orders`.\nServis se o nich dozví v jobi a web dostává zpět webhooky o zakázce\n(viz sekce Webhooks). Webhook má servis jeden – jednu adresu, na kterou\nchodí události, které si v jobi zaškrtne (objednávky a zakázky, faktury,\nzměna ceníku). Česky podrobně: docs/API_OBJEDNAVKY.md.\n\nFaktury (`/invoices`) – vystavení, čtení, PDF a změna stavu – potřebují\nmodul Fakturace a token se scope `invoices:write` (vystavovat a měnit\nstav) nebo `invoices:read` (jen číst). Česky podrobně: docs/API_FAKTURY.md.\n\nCeník a sklad jsou samostatné moduly. Servis, který má zapnutý jen\njeden z nich, dostane u druhého 404 – stejně jako když slug neexistuje.\nJe to schválně: přes API nemá jít zjišťovat, které servisy existují.\n"
  },
  "security": [],
  "servers": [
    {
      "url": "https://api.appjobi.com/v1",
      "description": "Produkce"
    },
    {
      "url": "https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1",
      "description": "Přímo edge funkce, bez cache a limitů. Pro ladění."
    }
  ],
  "paths": {
    "/catalog": {
      "get": {
        "summary": "Ceník oprav",
        "parameters": [
          {
            "$ref": "#/components/parameters/Service"
          },
          {
            "$ref": "#/components/parameters/IfNoneMatch"
          }
        ],
        "responses": {
          "200": {
            "description": "Ceník servisu",
            "headers": {
              "ETag": {
                "$ref": "#/components/headers/ETag"
              },
              "Cache-Control": {
                "$ref": "#/components/headers/CacheControl"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Katalog"
                }
              }
            }
          },
          "304": {
            "description": "Beze změny od posledního dotazu"
          },
          "400": {
            "$ref": "#/components/responses/ChybiService"
          },
          "404": {
            "$ref": "#/components/responses/Nedostupne"
          }
        }
      }
    },
    "/inventory": {
      "get": {
        "summary": "Sklad",
        "parameters": [
          {
            "$ref": "#/components/parameters/Service"
          },
          {
            "$ref": "#/components/parameters/IfNoneMatch"
          }
        ],
        "responses": {
          "200": {
            "description": "Sklad servisu",
            "headers": {
              "ETag": {
                "$ref": "#/components/headers/ETag"
              },
              "Cache-Control": {
                "$ref": "#/components/headers/CacheControl"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Sklad"
                }
              }
            }
          },
          "304": {
            "description": "Beze změny od posledního dotazu"
          },
          "400": {
            "$ref": "#/components/responses/ChybiService"
          },
          "404": {
            "$ref": "#/components/responses/Nedostupne"
          }
        }
      }
    },
    "/embed.js": {
      "get": {
        "summary": "Hotový skript, který ceník vykreslí na stránku",
        "description": "Vloží se do stránky takhle:\n\n```html\n<div id=\"jobi-cenik\"></div>\n<script src=\"https://api.appjobi.com/v1/embed.js?service=nazev-servisu\"></script>\n```\n",
        "parameters": [
          {
            "$ref": "#/components/parameters/Service"
          }
        ],
        "responses": {
          "200": {
            "description": "JavaScript",
            "content": {
              "application/javascript": {
                "schema": {
                  "type": "string"
                }
              }
            }
          }
        }
      }
    },
    "/booking": {
      "get": {
        "summary": "Nastavení online rezervací",
        "description": "Otevírací dny a hodiny pro formulář rezervace. 404, když servis rezervace nemá zapnuté.",
        "parameters": [
          {
            "$ref": "#/components/parameters/Service"
          }
        ],
        "responses": {
          "200": {
            "description": "Nastavení formuláře",
            "content": {
              "application/json": {
                "schema": {
                  "type": "object",
                  "properties": {
                    "service": {
                      "type": "string",
                      "description": "Název servisu"
                    },
                    "dny": {
                      "type": "array",
                      "items": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 7
                      },
                      "description": "1 = pondělí … 7 = neděle"
                    },
                    "od": {
                      "type": "string",
                      "example": "09:00"
                    },
                    "do": {
                      "type": "string",
                      "example": "17:00"
                    },
                    "krokMin": {
                      "type": "integer",
                      "example": 30
                    },
                    "uvod": {
                      "type": "string"
                    }
                  }
                }
              }
            }
          },
          "404": {
            "$ref": "#/components/responses/Nedostupne"
          }
        }
      },
      "post": {
        "summary": "Nová rezervace",
        "description": "Nezávazná rezervace termínu. Bez tokenu; chrání ji limit 10 rezervací za hodinu\nz jedné adresy a 60 za hodinu na servis (429) a skryté pole `web`, které musí\nzůstat prázdné. Servis dostane e-mail a rezervaci vidí v jobi v Kalendáři.\n",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "type": "object",
                "required": [
                  "service",
                  "name",
                  "phone",
                  "device"
                ],
                "properties": {
                  "service": {
                    "type": "string",
                    "description": "Slug servisu"
                  },
                  "name": {
                    "type": "string",
                    "maxLength": 120
                  },
                  "phone": {
                    "type": "string",
                    "maxLength": 40
                  },
                  "email": {
                    "type": "string",
                    "format": "email"
                  },
                  "device": {
                    "type": "string",
                    "maxLength": 160,
                    "description": "Zařízení (např. iPhone 13)"
                  },
                  "repair": {
                    "type": "string",
                    "maxLength": 200,
                    "description": "Co je potřeba opravit (volný text)"
                  },
                  "repair_id": {
                    "type": "string",
                    "format": "uuid",
                    "description": "Oprava z ceníku (`/catalog` → repairs[].id); název a cena se berou z ceníku"
                  },
                  "model_id": {
                    "type": "string",
                    "format": "uuid",
                    "description": "Model z ceníku (`/catalog` → models[].id)"
                  },
                  "preferred_at": {
                    "type": "string",
                    "format": "date-time",
                    "description": "Přání termínu; prázdné = kdykoliv"
                  },
                  "preferred_any_time": {
                    "type": "boolean",
                    "description": "Zákazník přijde kdykoliv během otevírací doby v den z `preferred_at`. Čas v `preferred_at` pak musí být v otevírací době, ale servis místo něj uvidí „kdykoliv“. Bez pole platí konkrétní čas."
                  },
                  "note": {
                    "type": "string",
                    "maxLength": 1000
                  },
                  "web": {
                    "type": "string",
                    "description": "Skryté pole proti robotům – nechte prázdné"
                  }
                }
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "Rezervace přijata",
            "content": {
              "application/json": {
                "schema": {
                  "type": "object",
                  "properties": {
                    "ok": {
                      "type": "boolean"
                    }
                  }
                }
              }
            }
          },
          "400": {
            "description": "Chybí nebo je špatně jméno",
            "telefon": null,
            "zařízení": null,
            "e-mail nebo termín": null
          },
          "404": {
            "$ref": "#/components/responses/Nedostupne"
          },
          "429": {
            "description": "Příliš mnoho rezervací; hlavička Retry-After"
          }
        }
      }
    },
    "/booking.js": {
      "get": {
        "summary": "Hotový formulář rezervace k vložení na web",
        "description": "`<div id=\"jobi-rezervace\"></div>` a `<script src=\"…/booking.js?service=slug\"></script>`.\nSkript vykreslí formulář, po odeslání zavolá `POST /booking` a ukáže poděkování.\n",
        "parameters": [
          {
            "$ref": "#/components/parameters/Service"
          }
        ],
        "responses": {
          "200": {
            "description": "JavaScript",
            "content": {
              "application/javascript": {
                "schema": {
                  "type": "string"
                }
              }
            }
          }
        }
      }
    },
    "/write": {
      "post": {
        "summary": "Zápis do skladu a ceníku",
        "description": "Produkty a opravy jde upravovat, zakládat (`create: true` u produktu;\noprava bez `id` se založí) i mazat (`delete: true`, jen podle `id`).\nZnačky, kategorie a modely (`brands`, `categories`, `models`) jde\nzakládat a přejmenovávat; mazání katalogu zůstává v aplikaci, protože\nkaskádou odnese modely i opravy. Vazby (`category_id`, `model_ids`,\n`product_ids`, `brand_id`) se přijmou jen na záznamy téhož servisu,\ncizí id se vynechá a oznámí v `errors`. Když v seznamu není žádné platné\nid, dosavadní vazby zůstanou; smaže je jen výslovně prázdný seznam.\nNová id jsou v `created_ids`.\n\nPořadí zpracování: brands → categories → models → repairs → products.\nLimit 30 zápisů za minutu na token.\n",
        "security": [
          {
            "TokenApi": []
          }
        ],
        "parameters": [
          {
            "name": "Idempotency-Key",
            "in": "header",
            "required": false,
            "schema": {
              "type": "string"
            },
            "description": "Doporučené. Když se požadavek při výpadku sítě odešle dvakrát,\npodruhé se vrátí uložená odpověď (hlavička `Idempotency-Replayed:\ntrue`) a nic se neprovede znovu. Stejný klíč s jiným tělem\nskončí na 409.\n"
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/Zapis"
              },
              "examples": {
                "sklad": {
                  "summary": "Doplnění skladu z pokladny",
                  "value": {
                    "products": [
                      {
                        "sku": "BAT-6S",
                        "stock": 4
                      }
                    ]
                  }
                },
                "cena": {
                  "summary": "Změna ceny opravy",
                  "value": {
                    "repairs": [
                      {
                        "id": "0a7587f1-1111-4222-8333-444455556666",
                        "price": 1490
                      }
                    ]
                  }
                },
                "katalog": {
                  "summary": "Nový model a oprava k němu",
                  "value": {
                    "models": [
                      {
                        "name": "iPhone 16",
                        "category_id": "0a7587f1-1111-4222-8333-444455556666"
                      }
                    ]
                  }
                },
                "novy_produkt": {
                  "summary": "Založení dílu ve skladu",
                  "value": {
                    "products": [
                      {
                        "create": true,
                        "name": "Baterie iPhone 16",
                        "sku": "BAT-16",
                        "price": 990,
                        "purchase_price": 450,
                        "min_stock": 2,
                        "stock": 5
                      }
                    ]
                  }
                },
                "smazani": {
                  "summary": "Smazání opravy",
                  "value": {
                    "repairs": [
                      {
                        "id": "0a7587f1-1111-4222-8333-444455556666",
                        "delete": true
                      }
                    ]
                  }
                }
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "Provedeno",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/VysledekZapisu"
                }
              }
            }
          },
          "207": {
            "description": "Provedeno částečně – některé položky měly chybu",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/VysledekZapisu"
                }
              }
            }
          },
          "400": {
            "description": "Tělo neobsahuje products ani repairs, nebo není platný JSON"
          },
          "401": {
            "description": "Chybějící, neplatný nebo odvolaný token"
          },
          "403": {
            "description": "Token nemá potřebný rozsah"
          },
          "409": {
            "description": "Idempotency-Key už byl použit s jiným tělem"
          },
          "429": {
            "description": "Překročen limit zápisů",
            "headers": {
              "Retry-After": {
                "schema": {
                  "type": "string"
                },
                "description": "Za kolik sekund to zkusit znovu"
              }
            }
          }
        }
      }
    },
    "/orders": {
      "post": {
        "summary": "Poslat nebo aktualizovat objednávky opravy",
        "description": "Objednávka opravy z formuláře na webu nebo z e-shopu („Pošlete nám\nzařízení“). V jobi se objeví v Zakázkách → Příchozí objednávky\na na stránce Dnes; když zařízení dorazí, servis z ní jedním\nkliknutím založí zakázku a web dostane webhook `order.converted`.\n\n**Idempotence:** `external_id` je v servisu jedinečné. Stejné číslo\nposlané znovu objednávku jen aktualizuje (PATCH – mění se jen\nposlaná pole, `null` hodnotu smaže). Když se nic nezměnilo, výsledek\nje `unchanged`. Opakovat požadavek po výpadku sítě je tedy bezpečné.\n\n**Stav:** `new` → `in_transit` (předáno dopravci) → `arrived`; zrušit\njde `cancelled`. `converted` nastavuje jen jobi (vznik zakázky); pak\njde měnit už jen `shipping.tracking`, `note` a `data`.\n\nLimit 60 požadavků za minutu na token, nejvýš 50 objednávek\nv požadavku, tělo do 512 kB.\n\n```bash\ncurl -X POST https://api.appjobi.com/v1/orders \\\n  -H \"Authorization: Bearer jobi_…\" \\\n  -H \"Content-Type: application/json\" \\\n  -d '{\"orders\":[{\"external_id\":\"SRV-2026-0123\",\"customer\":{\"name\":\"Jan Novák\",\"phone\":\"+420777123456\"},\"device\":{\"name\":\"iPhone 13\"},\"issue\":\"Prasklý displej\",\"shipping\":{\"inbound\":\"DPD\",\"outbound\":\"Zásilkovna\"}}]}'\n```\n",
        "security": [
          {
            "TokenApi": []
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "type": "object",
                "required": [
                  "orders"
                ],
                "properties": {
                  "orders": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": 50,
                    "items": {
                      "$ref": "#/components/schemas/Objednavka"
                    }
                  }
                }
              },
              "examples": {
                "nova": {
                  "summary": "Nová objednávka z formuláře „Zaslat zařízení“",
                  "value": {
                    "orders": [
                      {
                        "external_id": "SRV-2026-0123",
                        "source": "servis.example.cz",
                        "customer": {
                          "name": "Jan Novák",
                          "phone": "+420777123456",
                          "email": "jan@example.cz",
                          "address": {
                            "street": "Dlouhá 1",
                            "city": "Praha",
                            "zip": "110 00"
                          }
                        },
                        "device": {
                          "name": "iPhone 13",
                          "serial": "356789123456789",
                          "passcode": "1234",
                          "accessories": "obal"
                        },
                        "issue": "Prasklý displej, nereaguje dotyk",
                        "requested_repair": "Výměna displeje",
                        "shipping": {
                          "inbound": "DPD",
                          "outbound": "Zásilkovna",
                          "pickup_point": {
                            "id": "1234",
                            "name": "Z-BOX Praha 7"
                          }
                        },
                        "consent": {
                          "id": "c-7f3a9e21",
                          "signed_at": "2026-10-13T14:32:05+02:00",
                          "method": "checkbox",
                          "signer_name": "Jan Novák",
                          "ip": "203.0.113.7",
                          "user_agent": "Mozilla/5.0 …",
                          "terms_version": "2026-09",
                          "text_hash": "sha256:9f86d0…"
                        }
                      }
                    ]
                  }
                },
                "na_ceste": {
                  "summary": "Zákazník předal balík dopravci",
                  "value": {
                    "orders": [
                      {
                        "external_id": "SRV-2026-0123",
                        "status": "in_transit",
                        "shipping": {
                          "tracking": [
                            {
                              "carrier": "dpd",
                              "number": "13912345678901",
                              "direction": "inbound"
                            }
                          ]
                        }
                      }
                    ]
                  }
                },
                "zruseni": {
                  "summary": "Zákazník objednávku zrušil",
                  "value": {
                    "orders": [
                      {
                        "external_id": "SRV-2026-0123",
                        "status": "cancelled"
                      }
                    ]
                  }
                }
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "Vše uloženo",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/VysledekObjednavek"
                }
              }
            }
          },
          "207": {
            "description": "Některé položky mají chybu (`errors`), ostatní jsou uložené",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/VysledekObjednavek"
                }
              }
            }
          },
          "400": {
            "description": "Tělo není JSON",
            "chybí `orders` nebo je jich víc než 50": null
          },
          "401": {
            "description": "Chybějící",
            "neplatný nebo odvolaný token": null
          },
          "403": {
            "description": "Token nemá scope `orders`",
            "nebo servis nemá veřejné API": null
          },
          "413": {
            "description": "Tělo je větší než 512 kB"
          },
          "429": {
            "description": "Překročen limit 60 požadavků za minutu",
            "headers": {
              "Retry-After": {
                "schema": {
                  "type": "string"
                }
              }
            }
          }
        }
      },
      "get": {
        "summary": "Stav objednávky a zakázky v jobi",
        "description": "```bash\ncurl \"https://api.appjobi.com/v1/orders?external_id=SRV-2026-0123\" -H \"Authorization: Bearer jobi_…\"\n```\nOdpověď se necachuje.\n\n**Kdo zakázku přijme (servis s víc firmami):** s `preview=company` vrátí\nfirmu, na kterou bude zakázka – ještě před odesláním objednávky, aby ji\nweb ukázal na zakázkovém listu k podpisu: stabilní `id`, název, IČO,\nDIČ, plátcovství DPH, sídlo a zápis v rejstříku. Určí ji pravidla\nv Nastavení → Firmy podle zařízení, dopravy, pobočky a zákazníka\nk dnešnímu dni (pražský čas), nebo ke dni v `date`. Údaje respektují\npobočku stejně jako doklady tištěné z jobi. `{ \"company\": null }` =\nservis pravidla nemá, platí údaje z webu jako dosud; servis, jehož\npravidla ten den ještě neplatí, dostane hlavní firmu (`id: \"main\"`).\n\n`company.id` pošlete po podpisu zpět jako `consent.company_id` –\nzakázka pak vznikne na firmě, jejíž list zákazník odsouhlasil.\n\n```bash\ncurl \"https://api.appjobi.com/v1/orders?preview=company&device=Dyson%20V15&shipping=DPD\" -H \"Authorization: Bearer jobi_…\"\ncurl \"https://api.appjobi.com/v1/orders?preview=company&device=Dyson%20V15&date=2027-01-01\" -H \"Authorization: Bearer jobi_…\"\n```\n",
        "security": [
          {
            "TokenApi": []
          }
        ],
        "parameters": [
          {
            "name": "external_id",
            "in": "query",
            "description": "Číslo objednávky (bez `preview`)",
            "schema": {
              "type": "string",
              "maxLength": 100
            }
          },
          {
            "name": "preview",
            "in": "query",
            "description": "`company` – jen určit firmu pro novou objednávku",
            "schema": {
              "type": "string",
              "enum": [
                "company"
              ]
            }
          },
          {
            "name": "device",
            "in": "query",
            "description": "Pro preview: zařízení jako v `device.name`",
            "schema": {
              "type": "string",
              "maxLength": 200
            }
          },
          {
            "name": "model_id",
            "in": "query",
            "description": "Pro preview: `device.model_id`",
            "schema": {
              "type": "string",
              "format": "uuid"
            }
          },
          {
            "name": "shipping",
            "in": "query",
            "description": "Pro preview: `shipping.inbound` (prázdné = osobně)",
            "schema": {
              "type": "string",
              "maxLength": 100
            }
          },
          {
            "name": "branch_id",
            "in": "query",
            "description": "Pro preview: `branch_id`",
            "schema": {
              "type": "string",
              "format": "uuid"
            }
          },
          {
            "name": "phone",
            "in": "query",
            "description": "Pro preview: `customer.phone` (stálý zákazník servisu)",
            "schema": {
              "type": "string",
              "maxLength": 40
            }
          },
          {
            "name": "name",
            "in": "query",
            "description": "Pro preview: `customer.name`",
            "schema": {
              "type": "string",
              "maxLength": 200
            }
          },
          {
            "name": "company",
            "in": "query",
            "description": "Pro preview: `customer.company`",
            "schema": {
              "type": "string",
              "maxLength": 200
            }
          },
          {
            "name": "date",
            "in": "query",
            "description": "Pro preview: den (pražský čas), ke kterému se pravidla vyhodnotí; bez něj dnešek",
            "schema": {
              "type": "string",
              "format": "date",
              "example": "2027-01-01"
            }
          }
        ],
        "responses": {
          "200": {
            "description": "Objednávka, nebo s `preview=company` firma",
            "content": {
              "application/json": {
                "schema": {
                  "type": "object",
                  "properties": {
                    "order": {
                      "$ref": "#/components/schemas/StavObjednavky"
                    },
                    "company": {
                      "oneOf": [
                        {
                          "$ref": "#/components/schemas/PrijemceZakazky"
                        },
                        {
                          "type": "null"
                        }
                      ]
                    }
                  }
                }
              }
            }
          },
          "400": {
            "description": "Chybí external_id; u preview neplatné `date` nebo `branch_id`, které v servisu není"
          },
          "401": {
            "description": "Neplatný token"
          },
          "403": {
            "description": "Token nemá scope `orders`"
          },
          "404": {
            "description": "Objednávka s tímhle číslem v servisu není"
          }
        }
      }
    },
    "/order-form": {
      "get": {
        "summary": "Nastavení vložitelného formuláře objednávky",
        "description": "404, když servis formulář nemá zapnutý (Nastavení → API → Objednávky z webu) nebo nemá veřejné API.\n\nS `firma=1` vrátí místo nastavení `{ \"firma\": { nazev, ico, sidlo } | null }` – kdo zakázku\npřijme podle pravidel v Nastavení → Firmy (formulář to ukáže nad souhlasem). null = servis\npravidla nemá.\n",
        "parameters": [
          {
            "$ref": "#/components/parameters/Service"
          },
          {
            "name": "firma",
            "in": "query",
            "schema": {
              "type": "string",
              "enum": [
                "1"
              ]
            }
          },
          {
            "name": "device",
            "in": "query",
            "schema": {
              "type": "string",
              "maxLength": 200
            }
          },
          {
            "name": "model_id",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "uuid"
            }
          },
          {
            "name": "handoff",
            "in": "query",
            "schema": {
              "type": "string",
              "enum": [
                "osobne",
                "postou"
              ]
            }
          }
        ],
        "responses": {
          "200": {
            "description": "Nastavení (s `firma=1` firma)",
            "content": {
              "application/json": {
                "schema": {
                  "type": "object",
                  "properties": {
                    "service": {
                      "type": "string"
                    },
                    "uvod": {
                      "type": "string"
                    },
                    "podminky": {
                      "type": [
                        "string",
                        "null"
                      ],
                      "description": "Odkaz na obchodní podmínky"
                    },
                    "firma": {
                      "type": [
                        "object",
                        "null"
                      ],
                      "properties": {
                        "nazev": {
                          "type": [
                            "string",
                            "null"
                          ]
                        },
                        "ico": {
                          "type": [
                            "string",
                            "null"
                          ]
                        },
                        "sidlo": {
                          "type": [
                            "string",
                            "null"
                          ]
                        }
                      }
                    }
                  }
                }
              }
            }
          },
          "404": {
            "$ref": "#/components/responses/Nedostupne"
          }
        }
      },
      "post": {
        "summary": "Objednávka opravy z formuláře jobi",
        "description": "Bez tokenu, pro servisy bez vlastního formuláře. Objednávka vznikne se zdrojem\n„formulář Jobi“ a číslem JOBI-RRMMDD-XXXXXX; zaškrtnutý souhlas (`consent: true`)\nse uloží jako elektronické odsouhlasení (čas, IP, prohlížeč). Limit 10 objednávek\nza hodinu z jedné adresy a 60 na servis (429), skryté pole `web` musí zůstat prázdné.\n",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "type": "object",
                "required": [
                  "service",
                  "name",
                  "phone",
                  "device",
                  "issue",
                  "consent"
                ],
                "properties": {
                  "service": {
                    "type": "string"
                  },
                  "name": {
                    "type": "string",
                    "maxLength": 200
                  },
                  "phone": {
                    "type": "string",
                    "maxLength": 40
                  },
                  "email": {
                    "type": "string",
                    "format": "email"
                  },
                  "device": {
                    "type": "string",
                    "maxLength": 200
                  },
                  "serial": {
                    "type": "string",
                    "maxLength": 100
                  },
                  "issue": {
                    "type": "string",
                    "maxLength": 4000
                  },
                  "model_id": {
                    "type": "string",
                    "format": "uuid"
                  },
                  "repair_id": {
                    "type": "string",
                    "format": "uuid"
                  },
                  "handoff": {
                    "type": "string",
                    "enum": [
                      "osobne",
                      "postou"
                    ]
                  },
                  "street": {
                    "type": "string",
                    "description": "Adresa pro vrácení (povinná při handoff: postou)"
                  },
                  "city": {
                    "type": "string"
                  },
                  "zip": {
                    "type": "string"
                  },
                  "note": {
                    "type": "string",
                    "maxLength": 4000
                  },
                  "consent": {
                    "type": "boolean",
                    "description": "Souhlas se zakázkovým listem a podmínkami – musí být true"
                  },
                  "web": {
                    "type": "string",
                    "description": "Skryté pole proti robotům – nechte prázdné"
                  }
                }
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "Přijato – { ok: true, number: \"JOBI-261013-7KQ2MX\" }; u servisu s víc firmami i firma: { nazev, ico, sidlo }"
          },
          "400": {
            "description": "Chybí nebo je špatně vyplněné pole"
          },
          "404": {
            "$ref": "#/components/responses/Nedostupne"
          },
          "429": {
            "description": "Příliš mnoho objednávek; hlavička Retry-After"
          }
        }
      }
    },
    "/order-form.js": {
      "get": {
        "summary": "Hotový formulář objednávky k vložení na web",
        "description": "`<div id=\"jobi-objednavka\"></div>` a `<script src=\"…/order-form.js?service=slug\"></script>`.\nBarvu přebijete CSS proměnnou `--jobi-akcent` na `.jobi-obj`.\n",
        "parameters": [
          {
            "$ref": "#/components/parameters/Service"
          }
        ],
        "responses": {
          "200": {
            "description": "JavaScript",
            "content": {
              "application/javascript": {
                "schema": {
                  "type": "string"
                }
              }
            }
          }
        }
      }
    },
    "/invoices": {
      "post": {
        "summary": "Vystavit fakturu",
        "description": "Vytvoří fakturu, zálohovou fakturu nebo dobropis v jobi – stejné\nčíslování, údaje firmy a šablona jako faktura z aplikace. Zákazníkovi\nse nic samo neposílá. Potřebuje modul Fakturace a token se scope\n`invoices:write`.\n\n**Stav:** `status: \"draft\"` uloží koncept (číslo dostane hned, servis\nho v jobi zkontroluje a vystaví), `\"issued\"` fakturu rovnou vystaví.\nBez `status` platí výchozí volba servisu v Nastavení → Jobi Web a API\n(z výroby koncept).\n\n**Idempotence:** hlavička `Idempotency-Key` je povinná. Stejný klíč\nse stejným tělem vrátí původní odpověď (`Idempotency-Replayed: true`),\ns jiným tělem 409. `external_id` (číslo objednávky v e-shopu) je\nv servisu jedinečné – druhá faktura ke stejné objednávce nevznikne\n(409 s číslem té první).\n\n**Ceny:** `unit_price` je bez DPH; s `prices_include_vat: true` se\nz ceny s DPH dopočítá. Neplátce DPH posílá `vat_rate: 0`. Celková\nčástka v Kč se zaokrouhlí na celé koruny. Dobropis má položky se\nzápornou `unit_price` a `related_invoice` (id nebo číslo faktury).\n\nLimit 60 požadavků a 30 zápisů za minutu na token, nejvýš 100 položek,\ntělo do 256 kB.\n\n```bash\ncurl -X POST https://api.appjobi.com/v1/invoices \\\n  -H \"Authorization: Bearer jobi_…\" \\\n  -H \"Content-Type: application/json\" \\\n  -H \"Idempotency-Key: eshop-0042\" \\\n  -d '{\"external_id\":\"ESHOP-0042\",\"status\":\"issued\",\"customer\":{\"name\":\"Jan Novák\",\"email\":\"jan@example.cz\"},\"items\":[{\"name\":\"Výměna displeje\",\"qty\":1,\"unit_price\":2490,\"vat_rate\":21}]}'\n```\n",
        "security": [
          {
            "TokenApi": []
          }
        ],
        "parameters": [
          {
            "name": "Idempotency-Key",
            "in": "header",
            "required": true,
            "schema": {
              "type": "string",
              "maxLength": 200
            },
            "description": "Jedinečný klíč požadavku, např. číslo objednávky v e-shopu."
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/NovaFaktura"
              },
              "examples": {
                "faktura": {
                  "summary": "Faktura z e-shopu, rovnou vystavená",
                  "value": {
                    "external_id": "ESHOP-0042",
                    "status": "issued",
                    "customer": {
                      "name": "Jan Novák",
                      "email": "jan@example.cz",
                      "address": "Dlouhá 1, 110 00 Praha"
                    },
                    "due_days": 14,
                    "payment_method": "transfer",
                    "items": [
                      {
                        "name": "Výměna displeje iPhone 13",
                        "qty": 1,
                        "unit_price": 2490,
                        "vat_rate": 21
                      },
                      {
                        "name": "Ochranné sklo",
                        "qty": 2,
                        "unit": "ks",
                        "unit_price": 299,
                        "vat_rate": 21
                      }
                    ]
                  }
                },
                "zakazka": {
                  "summary": "Koncept faktury k zakázce v jobi",
                  "value": {
                    "order_code": "IRPAZ2601527",
                    "customer_id": "3f0c2a8e-5b1d-4c6e-9a7f-2d8b1e4c6a90",
                    "items": [
                      {
                        "name": "Oprava",
                        "qty": 1,
                        "unit_price": 1500,
                        "vat_rate": 21
                      }
                    ]
                  }
                },
                "dobropis": {
                  "summary": "Dobropis k vystavené faktuře",
                  "value": {
                    "kind": "credit_note",
                    "status": "issued",
                    "related_invoice": "FV2027-0042",
                    "customer": {
                      "name": "Jan Novák"
                    },
                    "items": [
                      {
                        "name": "Vrácení ochranného skla",
                        "qty": 1,
                        "unit_price": -299,
                        "vat_rate": 21
                      }
                    ]
                  }
                }
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "Faktura vznikla (nebo opakovaný požadavek se stejným klíčem)",
            "headers": {
              "Idempotency-Replayed": {
                "schema": {
                  "type": "string"
                },
                "description": "`true` u opakovaného požadavku"
              }
            },
            "content": {
              "application/json": {
                "schema": {
                  "type": "object",
                  "properties": {
                    "invoice": {
                      "$ref": "#/components/schemas/Faktura"
                    }
                  }
                }
              }
            }
          },
          "400": {
            "description": "Chybí Idempotency-Key, tělo není JSON nebo neprošlo kontrolou (`errors` – seznam chyb)"
          },
          "401": {
            "description": "Chybějící, neplatný nebo odvolaný token"
          },
          "403": {
            "description": "Token nemá scope invoices:write, nebo servis nemá API či Fakturaci"
          },
          "409": {
            "description": "Faktura s tímto external_id už existuje (`invoice` – její id a číslo), zakázka už je vyfakturovaná, nebo Idempotency-Key s jiným tělem"
          },
          "413": {
            "description": "Tělo je větší než 256 kB"
          },
          "422": {
            "description": "Odběratel, firma, pobočka nebo související faktura nepatří servisu; vystavení bez údajů firmy"
          },
          "429": {
            "description": "Překročen limit požadavků",
            "headers": {
              "Retry-After": {
                "schema": {
                  "type": "string"
                }
              }
            }
          }
        }
      },
      "get": {
        "summary": "Faktura, nebo seznam faktur",
        "description": "S jedním z parametrů `id`, `number` nebo `external_id` vrátí jednu\nfakturu i s položkami a QR platbou (`{ \"invoice\": … }`). Bez nich\nvrátí seznam bez položek, od naposledy změněných\n(`{ \"invoices\": […], \"next_cursor\": … }`); další stránku načtete\ns `cursor=<next_cursor>`. Pro synchronizaci s účetnictvím použijte\n`updated_since`. Stačí scope `invoices:read`. Odpověď se necachuje.\n\n```bash\ncurl \"https://api.appjobi.com/v1/invoices?external_id=ESHOP-0042\" -H \"Authorization: Bearer jobi_…\"\ncurl \"https://api.appjobi.com/v1/invoices?status=paid&updated_since=2027-01-01T00:00:00Z\" -H \"Authorization: Bearer jobi_…\"\n```\n",
        "security": [
          {
            "TokenApi": []
          }
        ],
        "parameters": [
          {
            "$ref": "#/components/parameters/FakturaId"
          },
          {
            "$ref": "#/components/parameters/FakturaCislo"
          },
          {
            "$ref": "#/components/parameters/FakturaExterni"
          },
          {
            "name": "status",
            "in": "query",
            "schema": {
              "type": "string",
              "enum": [
                "draft",
                "issued",
                "sent",
                "paid",
                "overdue",
                "cancelled"
              ]
            }
          },
          {
            "name": "kind",
            "in": "query",
            "schema": {
              "type": "string",
              "enum": [
                "invoice",
                "proforma",
                "credit_note"
              ]
            }
          },
          {
            "name": "from",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date"
            },
            "description": "Datum vystavení od"
          },
          {
            "name": "to",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date"
            },
            "description": "Datum vystavení do"
          },
          {
            "name": "updated_since",
            "in": "query",
            "schema": {
              "type": "string",
              "format": "date-time"
            },
            "description": "Jen faktury změněné od tohoto okamžiku"
          },
          {
            "name": "limit",
            "in": "query",
            "schema": {
              "type": "integer",
              "minimum": 1,
              "maximum": 100,
              "default": 50
            }
          },
          {
            "name": "cursor",
            "in": "query",
            "schema": {
              "type": "string"
            },
            "description": "`next_cursor` z předchozí stránky"
          }
        ],
        "responses": {
          "200": {
            "description": "Faktura, nebo stránka seznamu",
            "content": {
              "application/json": {
                "schema": {
                  "oneOf": [
                    {
                      "type": "object",
                      "properties": {
                        "invoice": {
                          "$ref": "#/components/schemas/Faktura"
                        }
                      }
                    },
                    {
                      "type": "object",
                      "properties": {
                        "invoices": {
                          "type": "array",
                          "items": {
                            "$ref": "#/components/schemas/Faktura"
                          }
                        },
                        "next_cursor": {
                          "type": [
                            "string",
                            "null"
                          ]
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "400": {
            "description": "Neplatný filtr nebo víc adres faktury najednou"
          },
          "401": {
            "description": "Neplatný token"
          },
          "403": {
            "description": "Token nemá scope invoices:read ani invoices:write"
          },
          "404": {
            "description": "Faktura v servisu neexistuje"
          }
        }
      }
    },
    "/invoices/status": {
      "post": {
        "summary": "Vystavit, označit zaplacenou, stornovat",
        "description": "`issue` vystaví koncept, `paid` označí fakturu jako zaplacenou\n(volitelně `paid_at` a `payment_method`), `cancel` ji stornuje.\nZaplacenou fakturu stornovat nejde – vystavte dobropis. Opakovaná\nstejná změna nic nemění a vrátí `result: unchanged`, takže je\nbezpečné ji poslat znovu. Scope `invoices:write`.\n\n```bash\ncurl -X POST https://api.appjobi.com/v1/invoices/status \\\n  -H \"Authorization: Bearer jobi_…\" -H \"Content-Type: application/json\" \\\n  -d '{\"external_id\":\"ESHOP-0042\",\"action\":\"paid\",\"payment_method\":\"card\"}'\n```\n",
        "security": [
          {
            "TokenApi": []
          }
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "type": "object",
                "required": [
                  "action"
                ],
                "description": "Fakturu adresujte právě jedním z id, number, external_id.",
                "properties": {
                  "id": {
                    "type": "string",
                    "format": "uuid"
                  },
                  "number": {
                    "type": "string"
                  },
                  "external_id": {
                    "type": "string"
                  },
                  "action": {
                    "type": "string",
                    "enum": [
                      "issue",
                      "paid",
                      "cancel"
                    ]
                  },
                  "paid_at": {
                    "type": "string",
                    "format": "date-time",
                    "description": "Jen u paid; bez něj teď"
                  },
                  "payment_method": {
                    "type": "string",
                    "enum": [
                      "cash",
                      "card",
                      "transfer",
                      "other"
                    ]
                  }
                }
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "Hotovo",
            "content": {
              "application/json": {
                "schema": {
                  "type": "object",
                  "properties": {
                    "result": {
                      "type": "string",
                      "enum": [
                        "updated",
                        "unchanged"
                      ]
                    },
                    "invoice": {
                      "$ref": "#/components/schemas/Faktura"
                    }
                  }
                }
              }
            }
          },
          "400": {
            "description": "Neplatný požadavek"
          },
          "404": {
            "description": "Faktura v servisu neexistuje"
          },
          "409": {
            "description": "Změna v tomhle stavu nejde (např. storno zaplacené faktury, zaplacení konceptu)"
          },
          "422": {
            "description": "Koncept nejde vystavit – chybí odběratel nebo položky"
          }
        }
      }
    },
    "/invoices/pdf": {
      "get": {
        "summary": "PDF faktury",
        "description": "PDF ve stejné šabloně jako z aplikace. Vytvoří se při prvním stažení\na uloží; znovu se generuje, jen když se faktura nebo šablona změní.\nNová PDF: nejvýš 10 za minutu a 200 za den na servis, uložená se\nstahují bez omezení. Stačí scope `invoices:read`.\n",
        "security": [
          {
            "TokenApi": []
          }
        ],
        "parameters": [
          {
            "$ref": "#/components/parameters/FakturaId"
          },
          {
            "$ref": "#/components/parameters/FakturaCislo"
          },
          {
            "$ref": "#/components/parameters/FakturaExterni"
          }
        ],
        "responses": {
          "200": {
            "description": "PDF",
            "content": {
              "application/pdf": {
                "schema": {
                  "type": "string",
                  "format": "binary"
                }
              }
            }
          },
          "404": {
            "description": "Faktura v servisu neexistuje"
          },
          "429": {
            "description": "Překročen limit nových PDF"
          },
          "503": {
            "description": "PDF teď nejde vytvořit – použijte /invoices/html a vytiskněte z prohlížeče"
          }
        }
      }
    },
    "/invoices/html": {
      "get": {
        "summary": "Faktura jako stránka k tisku",
        "description": "Stejný doklad jako HTML. Hodí se pro náhled nebo tisk z prohlížeče\n(Uložit jako PDF). Stránka nespouští skripty. Stačí scope `invoices:read`.\n",
        "security": [
          {
            "TokenApi": []
          }
        ],
        "parameters": [
          {
            "$ref": "#/components/parameters/FakturaId"
          },
          {
            "$ref": "#/components/parameters/FakturaCislo"
          },
          {
            "$ref": "#/components/parameters/FakturaExterni"
          }
        ],
        "responses": {
          "200": {
            "description": "HTML dokladu",
            "content": {
              "text/html": {
                "schema": {
                  "type": "string"
                }
              }
            }
          },
          "404": {
            "description": "Faktura v servisu neexistuje"
          }
        }
      }
    }
  },
  "components": {
    "securitySchemes": {
      "TokenApi": {
        "type": "http",
        "scheme": "bearer",
        "description": "Token vydá majitel nebo admin servisu v Nastavení → API. Ukáže se\njednou; v databázi je dál jen jeho otisk.\n"
      }
    },
    "parameters": {
      "Service": {
        "name": "service",
        "in": "query",
        "required": true,
        "schema": {
          "type": "string"
        },
        "description": "Adresa servisu ve veřejném API (Nastavení → Základní údaje).",
        "example": "ukazkovy-servis"
      },
      "IfNoneMatch": {
        "name": "If-None-Match",
        "in": "header",
        "required": false,
        "schema": {
          "type": "string"
        },
        "description": "ETag z minulé odpovědi. Když se nic nezměnilo, přijde 304."
      },
      "FakturaId": {
        "name": "id",
        "in": "query",
        "schema": {
          "type": "string",
          "format": "uuid"
        },
        "description": "Id faktury v jobi"
      },
      "FakturaCislo": {
        "name": "number",
        "in": "query",
        "schema": {
          "type": "string"
        },
        "description": "Číslo faktury, např. FV2027-0042",
        "example": "FV2027-0042"
      },
      "FakturaExterni": {
        "name": "external_id",
        "in": "query",
        "schema": {
          "type": "string",
          "maxLength": 100
        },
        "description": "Vaše číslo z pole external_id"
      }
    },
    "headers": {
      "ETag": {
        "schema": {
          "type": "string"
        },
        "description": "Otisk obsahu. `generated_at` se do něj nepočítá."
      },
      "CacheControl": {
        "schema": {
          "type": "string"
        },
        "description": "public, max-age=300"
      }
    },
    "responses": {
      "ChybiService": {
        "description": "Chybí parametr service"
      },
      "Nedostupne": {
        "description": "Servis s tou adresou neexistuje, nebo nemá zapnutý příslušný modul.\nObojí vrací totéž schválně.\n"
      }
    },
    "schemas": {
      "Servis": {
        "type": "object",
        "properties": {
          "name": {
            "type": "string"
          },
          "slug": {
            "type": "string"
          }
        }
      },
      "Dph": {
        "type": "object",
        "description": "Podle čeho se dopočítávají varianty cen.",
        "properties": {
          "payer": {
            "type": "boolean",
            "description": "Je servis plátce DPH?"
          },
          "rate": {
            "type": "number",
            "description": "Sazba v procentech; u neplátce 0"
          },
          "prices_include_vat": {
            "type": "boolean",
            "description": "Zadává servis ceny včetně daně?"
          }
        }
      },
      "Ceny": {
        "type": "object",
        "description": "Cena ve třech podobách, ať si web vybere. Neplátce DPH má ve všech\ntřech stejnou hodnotu.\n",
        "properties": {
          "price": {
            "type": "number",
            "description": "Tak, jak ji servis zadává"
          },
          "price_incl_vat": {
            "type": "number"
          },
          "price_excl_vat": {
            "type": "number"
          }
        }
      },
      "Katalog": {
        "type": "object",
        "properties": {
          "service": {
            "$ref": "#/components/schemas/Servis"
          },
          "vat": {
            "$ref": "#/components/schemas/Dph"
          },
          "brands": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "id": {
                  "type": "string",
                  "format": "uuid"
                },
                "name": {
                  "type": "string"
                }
              }
            }
          },
          "categories": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "id": {
                  "type": "string",
                  "format": "uuid"
                },
                "brand_id": {
                  "type": "string",
                  "format": "uuid"
                },
                "name": {
                  "type": "string"
                }
              }
            }
          },
          "models": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "id": {
                  "type": "string",
                  "format": "uuid"
                },
                "category_id": {
                  "type": "string",
                  "format": "uuid"
                },
                "name": {
                  "type": "string"
                }
              }
            }
          },
          "repairs": {
            "type": "array",
            "items": {
              "allOf": [
                {
                  "$ref": "#/components/schemas/Ceny"
                },
                {
                  "type": "object",
                  "properties": {
                    "id": {
                      "type": "string",
                      "format": "uuid"
                    },
                    "name": {
                      "type": "string"
                    },
                    "details": {
                      "type": "string"
                    },
                    "estimated_time": {
                      "type": "integer",
                      "description": "Minuty"
                    },
                    "estimated_time_label": {
                      "type": "string",
                      "description": "Totéž pro člověka – „2 hodiny“, „3 dny“.",
                      "example": "2 hodiny"
                    },
                    "model_ids": {
                      "type": "array",
                      "items": {
                        "type": "string",
                        "format": "uuid"
                      },
                      "description": "Jen modely, které jsou samy veřejné. Oprava, která\nzbyla bez jediného veřejného modelu, se neposílá vůbec.\n"
                    },
                    "model_order": {
                      "type": "object",
                      "additionalProperties": {
                        "type": "integer"
                      },
                      "description": "Pozice opravy v seznamu konkrétního modelu: klíč je id modelu.\nSeznam `repairs` je řazený společně; opravy skupinované podle modelu\nseřaďte podle tohoto čísla (model bez klíče = pořadí v seznamu `repairs`).\n"
                    }
                  }
                }
              ]
            }
          },
          "generated_at": {
            "type": "string",
            "format": "date-time"
          }
        }
      },
      "Sklad": {
        "type": "object",
        "properties": {
          "service": {
            "$ref": "#/components/schemas/Servis"
          },
          "vat": {
            "$ref": "#/components/schemas/Dph"
          },
          "availability_mode": {
            "type": "string",
            "enum": [
              "hidden",
              "boolean",
              "exact"
            ],
            "description": "Co servis o dostupnosti prozrazuje. Volí se v Nastavení → API."
          },
          "categories": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "id": {
                  "type": "string",
                  "format": "uuid"
                },
                "name": {
                  "type": "string"
                }
              }
            }
          },
          "products": {
            "type": "array",
            "items": {
              "allOf": [
                {
                  "$ref": "#/components/schemas/Ceny"
                },
                {
                  "type": "object",
                  "properties": {
                    "id": {
                      "type": "string",
                      "format": "uuid"
                    },
                    "category_id": {
                      "type": [
                        "string",
                        "null"
                      ],
                      "format": "uuid"
                    },
                    "name": {
                      "type": "string"
                    },
                    "sku": {
                      "type": [
                        "string",
                        "null"
                      ]
                    },
                    "description": {
                      "type": "string"
                    },
                    "image_url": {
                      "type": [
                        "string",
                        "null"
                      ]
                    },
                    "model_ids": {
                      "type": "array",
                      "items": {
                        "type": "string",
                        "format": "uuid"
                      }
                    },
                    "availability": {
                      "oneOf": [
                        {
                          "type": "string",
                          "enum": [
                            "in_stock",
                            "out_of_stock"
                          ]
                        },
                        {
                          "type": "integer"
                        }
                      ],
                      "description": "Chybí úplně, když je režim `hidden` – schválně se\nneposílá null, ať web nemusí rozlišovat „nevíme“\nod „není skladem“.\n"
                    }
                  }
                }
              ]
            }
          },
          "generated_at": {
            "type": "string",
            "format": "date-time"
          }
        }
      },
      "Zapis": {
        "type": "object",
        "minProperties": 1,
        "properties": {
          "products": {
            "type": "array",
            "maxItems": 200,
            "items": {
              "type": "object",
              "description": "Úprava se adresuje přes `id` nebo `sku`. `create: true` založí nový\nprodukt (`name` povinné, `sku` volitelné, `stock` jde rovnou do skladu).\n`delete: true` smaže produkt podle `id` včetně zásoby a rezervací.\n",
              "properties": {
                "id": {
                  "type": "string",
                  "format": "uuid"
                },
                "sku": {
                  "type": "string"
                },
                "create": {
                  "type": "boolean"
                },
                "delete": {
                  "type": "boolean"
                },
                "name": {
                  "type": "string",
                  "maxLength": 200
                },
                "description": {
                  "type": "string",
                  "maxLength": 2000
                },
                "stock": {
                  "type": "integer",
                  "minimum": 0
                },
                "warehouse": {
                  "type": "string",
                  "description": "Id nebo název skladu pro `stock`; bez něj výchozí sklad"
                },
                "price": {
                  "type": "number",
                  "minimum": 0
                },
                "purchase_price": {
                  "type": "number",
                  "minimum": 0
                },
                "min_stock": {
                  "type": "integer",
                  "minimum": 0
                },
                "supplier_sku": {
                  "type": "string",
                  "maxLength": 80
                },
                "category_id": {
                  "type": "string",
                  "format": "uuid",
                  "nullable": true,
                  "description": "Kategorie skladu"
                },
                "model_ids": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "format": "uuid"
                  }
                },
                "public_visible": {
                  "type": "boolean"
                }
              }
            }
          },
          "repairs": {
            "type": "array",
            "maxItems": 200,
            "items": {
              "type": "object",
              "description": "Úprava se adresuje jen přes `id` – „Výměna displeje“ má servis\nu každého modelu jinou. Bez `id` a s `name` se založí nová oprava\n(`model_ids` povinné). `delete: true` smaže opravu podle `id`.\n",
              "properties": {
                "id": {
                  "type": "string",
                  "format": "uuid"
                },
                "delete": {
                  "type": "boolean"
                },
                "name": {
                  "type": "string",
                  "maxLength": 200
                },
                "details": {
                  "type": "string",
                  "maxLength": 2000
                },
                "price": {
                  "type": "number",
                  "minimum": 0
                },
                "costs": {
                  "type": "number",
                  "minimum": 0
                },
                "estimated_time": {
                  "type": "integer",
                  "minimum": 0
                },
                "model_ids": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "format": "uuid"
                  }
                },
                "product_ids": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "format": "uuid"
                  }
                },
                "public_visible": {
                  "type": "boolean"
                }
              }
            }
          },
          "brands": {
            "type": "array",
            "maxItems": 200,
            "items": {
              "type": "object",
              "description": "Bez `id` se založí, s `id` přejmenuje. Mazání jen v aplikaci.",
              "properties": {
                "id": {
                  "type": "string",
                  "format": "uuid"
                },
                "name": {
                  "type": "string",
                  "maxLength": 120
                },
                "public_visible": {
                  "type": "boolean"
                }
              }
            }
          },
          "categories": {
            "type": "array",
            "maxItems": 200,
            "items": {
              "type": "object",
              "description": "Kategorie zařízení pod značkou (`brand_id` povinné u nové).",
              "properties": {
                "id": {
                  "type": "string",
                  "format": "uuid"
                },
                "name": {
                  "type": "string",
                  "maxLength": 120
                },
                "brand_id": {
                  "type": "string",
                  "format": "uuid"
                },
                "public_visible": {
                  "type": "boolean"
                }
              }
            }
          },
          "models": {
            "type": "array",
            "maxItems": 200,
            "items": {
              "type": "object",
              "description": "Model pod kategorií (`category_id` povinné u nového).",
              "properties": {
                "id": {
                  "type": "string",
                  "format": "uuid"
                },
                "name": {
                  "type": "string",
                  "maxLength": 160
                },
                "category_id": {
                  "type": "string",
                  "format": "uuid"
                },
                "public_visible": {
                  "type": "boolean"
                }
              }
            }
          }
        }
      },
      "VysledekZapisu": {
        "type": "object",
        "properties": {
          "ok": {
            "type": "boolean"
          },
          "products": {
            "$ref": "#/components/schemas/PocetZmen"
          },
          "repairs": {
            "$ref": "#/components/schemas/PocetZmen"
          },
          "brands": {
            "$ref": "#/components/schemas/PocetZmen"
          },
          "categories": {
            "$ref": "#/components/schemas/PocetZmen"
          },
          "models": {
            "$ref": "#/components/schemas/PocetZmen"
          },
          "errors": {
            "type": "array",
            "items": {
              "type": "string"
            },
            "description": "Je tam jen když něco neprošlo. Odpověď má pak stav 207."
          }
        }
      },
      "PocetZmen": {
        "type": "object",
        "properties": {
          "updated": {
            "type": "integer"
          },
          "created": {
            "type": "integer"
          },
          "deleted": {
            "type": "integer"
          },
          "created_ids": {
            "type": "array",
            "items": {
              "type": "string",
              "format": "uuid"
            },
            "description": "Id nově založených záznamů v pořadí, v jakém byly v požadavku."
          },
          "not_found": {
            "type": "array",
            "items": {
              "type": "string"
            },
            "description": "Položky, které v tomhle servisu nejsou. Cizí id se chová stejně\njako neexistující – přes API nejde zjišťovat cizí data.\n"
          }
        }
      },
      "Objednavka": {
        "type": "object",
        "required": [
          "external_id"
        ],
        "description": "Mění se jen poslaná pole. Text se ořízne o mezery; prázdný text = smazat.\nVazby (`branch_id`, `device.model_id`, `repair_id`) se přijmou jen na\nzáznamy tohoto servisu – cizí id se vynechá a ohlásí v `errors`.\n",
        "properties": {
          "external_id": {
            "type": "string",
            "maxLength": 100,
            "description": "Číslo objednávky ve vašem systému (SRV-2026-0123). Jedinečné v servisu."
          },
          "status": {
            "type": "string",
            "enum": [
              "new",
              "in_transit",
              "arrived",
              "cancelled"
            ]
          },
          "reopen": {
            "type": "boolean",
            "description": "Jen se status arrived: obnoví zrušenou objednávku, když balík fyzicky dorazil (vrátí se mezi příchozí jako Dorazilo). U objednávky převedené na zakázku/reklamaci se odmítne."
          },
          "source": {
            "type": "string",
            "maxLength": 80,
            "description": "Odkud objednávka je (web, e-shop). Bez něj název tokenu."
          },
          "branch_id": {
            "type": [
              "string",
              "null"
            ],
            "format": "uuid",
            "description": "Pobočka servisu, kam zařízení jede."
          },
          "customer": {
            "type": "object",
            "properties": {
              "name": {
                "type": "string",
                "maxLength": 200
              },
              "phone": {
                "type": "string",
                "maxLength": 40
              },
              "email": {
                "type": "string",
                "format": "email",
                "maxLength": 200
              },
              "company": {
                "type": "string",
                "maxLength": 200
              },
              "ico": {
                "type": "string",
                "maxLength": 20
              },
              "dic": {
                "type": "string",
                "maxLength": 20
              },
              "address": {
                "oneOf": [
                  {
                    "type": "string"
                  },
                  {
                    "type": "object",
                    "properties": {
                      "street": {
                        "type": "string",
                        "maxLength": 200
                      },
                      "city": {
                        "type": "string",
                        "maxLength": 120
                      },
                      "zip": {
                        "type": "string",
                        "maxLength": 20
                      }
                    }
                  }
                ]
              }
            }
          },
          "device": {
            "oneOf": [
              {
                "type": "string"
              },
              {
                "type": "object",
                "properties": {
                  "name": {
                    "type": "string",
                    "maxLength": 200,
                    "description": "Zařízení (model) tak, jak ho zadal zákazník"
                  },
                  "model_id": {
                    "type": "string",
                    "format": "uuid",
                    "description": "Model z ceníku (`/catalog` → models[].id) – má přednost při příjmu"
                  },
                  "serial": {
                    "type": "string",
                    "maxLength": 100,
                    "description": "Sériové číslo nebo IMEI (jde i jako `imei`)"
                  },
                  "passcode": {
                    "type": "string",
                    "maxLength": 100,
                    "description": "Heslo / kód obrazovky"
                  },
                  "accessories": {
                    "type": "string",
                    "maxLength": 500
                  }
                }
              }
            ]
          },
          "issue": {
            "type": "string",
            "maxLength": 4000,
            "description": "Popis závady"
          },
          "requested_repair": {
            "type": "string",
            "maxLength": 1000,
            "description": "Požadovaná oprava"
          },
          "repair_id": {
            "type": "string",
            "format": "uuid",
            "description": "Oprava z ceníku – při příjmu se přidá i s cenou"
          },
          "shipping": {
            "type": "object",
            "properties": {
              "inbound": {
                "type": "string",
                "maxLength": 100,
                "description": "Doprava do servisu (DPD, Zásilkovna, osobně)"
              },
              "outbound": {
                "type": "string",
                "maxLength": 100,
                "description": "Doprava zpět"
              },
              "pickup_point": {
                "description": "Výdejní místo pro vrácení (text nebo objekt id/name/street/city/zip)",
                "oneOf": [
                  {
                    "type": "string",
                    "maxLength": 500
                  },
                  {
                    "type": "object"
                  }
                ]
              },
              "return_address": {
                "oneOf": [
                  {
                    "type": "string",
                    "maxLength": 500
                  },
                  {
                    "type": "object"
                  }
                ]
              },
              "tracking": {
                "type": "array",
                "maxItems": 20,
                "description": "Celý seznam sledovacích čísel (nahradí uložený). Bez `carrier` se dopravce odhadne z `inbound`/`outbound`.",
                "items": {
                  "oneOf": [
                    {
                      "type": "string"
                    },
                    {
                      "type": "object",
                      "required": [
                        "number"
                      ],
                      "properties": {
                        "carrier": {
                          "type": "string",
                          "description": "dpd, zasilkovna, ppl, gls, ceska_posta, balikovna – nebo název"
                        },
                        "number": {
                          "type": "string",
                          "maxLength": 60
                        },
                        "direction": {
                          "type": "string",
                          "enum": [
                            "inbound",
                            "outbound"
                          ]
                        },
                        "url": {
                          "type": "string",
                          "description": "Vlastní odkaz na sledování (https); jinak ho jobi sestaví podle dopravce"
                        }
                      }
                    }
                  ]
                }
              }
            }
          },
          "consent": {
            "$ref": "#/components/schemas/Souhlas"
          },
          "note": {
            "type": "string",
            "maxLength": 4000
          },
          "data": {
            "type": "object",
            "description": "Cokoli dalšího (cena dopravy, číslo platby…), nejvýš 20 kB. Jobi to jen uloží – s jedinou výjimkou: `tisteny_list` u objednávky bez `consent` (zákazník si zakázkový list vytiskl a podepsal na papír). Pak o firmě zakázky rozhoduje den tisku a firma z hlavičky listu, stejně jako `signed_at` a `company_id` u souhlasu.",
            "properties": {
              "tisteny_list": {
                "type": "object",
                "required": [
                  "printed_on"
                ],
                "properties": {
                  "printed_on": {
                    "type": "string",
                    "format": "date",
                    "description": "Pražský den prvního tisku listu",
                    "example": "2026-12-30"
                  },
                  "company_id": {
                    "type": "string",
                    "description": "Firma z hlavičky listu: `main` nebo `company.id` z `preview=company`. Nepovinné.",
                    "example": "main"
                  }
                }
              }
            }
          }
        }
      },
      "Souhlas": {
        "type": [
          "object",
          "null"
        ],
        "required": [
          "id",
          "signed_at"
        ],
        "description": "Elektronické odsouhlasení zakázkového listu zákazníkem na vašem webu.\nPři založení zakázky se přenese na zakázku a vytiskne se na zakázkovém\nlistu v kolonce podpisu převzetí: s obrázkem podpisu obrázek, jinak\n„Elektronicky odsouhlaseno 13. 10. 2026 14:32 · ID … · formulář …“.\nJobi je jen kopie – důkaz (přesné znění, které zákazník viděl, a log\nodsouhlasení) si uchovejte u sebe, viz docs/API_OBJEDNAVKY.md.\nStejné `id` poslané znovu nic nemění (ani obrázek se nenahraje znovu).\n\n**Víc firem v servisu:** o firmě, která zakázku přijme, rozhoduje den\n`signed_at` (pražský čas) – ne den odeslání objednávky ani den, kdy\nji servis převede na zakázku. Po uložení souhlasu se firma objednávky\nnemění, dokud nepřijde souhlas s jiným `id`.\n",
        "properties": {
          "id": {
            "type": "string",
            "maxLength": 100,
            "description": "Vaše ID odsouhlasení – jedinečné, náhodné (UUID), ne pořadové číslo"
          },
          "signed_at": {
            "type": "string",
            "format": "date-time",
            "description": "Kdy zákazník odsouhlasil (ISO 8601 s časovou zónou)"
          },
          "method": {
            "type": "string",
            "enum": [
              "checkbox",
              "drawn",
              "sms_code",
              "email_code",
              "bankid",
              "other"
            ],
            "description": "Bez hodnoty: drawn, když je obrázek, jinak checkbox"
          },
          "signer_name": {
            "type": "string",
            "maxLength": 200
          },
          "ip": {
            "type": "string",
            "maxLength": 64,
            "description": "IP adresa zákazníka (IPv4/IPv6)"
          },
          "user_agent": {
            "type": "string",
            "maxLength": 500
          },
          "terms_version": {
            "type": "string",
            "maxLength": 100,
            "description": "Verze obchodních podmínek / reklamačního řádu"
          },
          "document_version": {
            "type": "string",
            "maxLength": 100,
            "description": "Verze textu zakázkového listu"
          },
          "text_hash": {
            "type": "string",
            "maxLength": 200,
            "description": "Otisk přesného textu, který zákazník odsouhlasil (např. sha256:…)"
          },
          "terms_url": {
            "type": "string",
            "description": "Odkaz na znění podmínek (https)"
          },
          "company_id": {
            "type": "string",
            "description": "`company.id` z `GET /orders?preview=company`, tedy firma, jejíž\nzakázkový list zákazník viděl: `main` (hlavní firma servisu) nebo\nid firmy. Platí to, co zákazník podepsal: když se liší od firmy,\nkterou pravidla servisu určí ke dni `signed_at` (pravidla se mezi\npodpisem a odesláním změnila, náhled byl z jiného dne), objednávka\nse uloží na odsouhlasenou firmu a odpověď nese `warnings`; servis\nrozdíl uvidí u objednávky. Firma, která servisu nepatří, je\narchivovaná nebo v den souhlasu ještě nevystavuje doklady, skončí\nchybou položky v `errors` a objednávka se neuloží. Bez hodnoty se\nfirma určí pravidly ke dni `signed_at`.\n",
            "example": "main"
          },
          "signature_image": {
            "type": "string",
            "description": "Podpis nakreslený na displeji: `data:image/png;base64,…` (nebo jpeg), nejvýš 200 kB,\nnebo https odkaz, odkud si ho jobi stáhne. Uloží se do soukromého úložiště servisu.\n"
          }
        }
      },
      "VysledekObjednavek": {
        "type": "object",
        "properties": {
          "ok": {
            "type": "boolean"
          },
          "orders": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "index": {
                  "type": "integer",
                  "description": "Pořadí v požadavku"
                },
                "external_id": {
                  "type": "string"
                },
                "result": {
                  "type": "string",
                  "enum": [
                    "created",
                    "updated",
                    "unchanged"
                  ]
                },
                "status": {
                  "type": "string",
                  "enum": [
                    "new",
                    "in_transit",
                    "arrived",
                    "converted",
                    "cancelled"
                  ]
                },
                "ticket_code": {
                  "type": [
                    "string",
                    "null"
                  ]
                }
              }
            }
          },
          "errors": {
            "type": "array",
            "items": {
              "type": "string"
            },
            "description": "Chyby po položkách („orders[1]: customer.email nevypadá platně“). Odpověď má pak stav 207."
          },
          "warnings": {
            "type": "array",
            "items": {
              "type": "string"
            },
            "description": "Upozornění k uloženým položkám – např. zákazník odsouhlasil zakázkový list jiné firmy, než určují pravidla servisu (`consent.company_id`). Stav odpovědi nemění."
          }
        }
      },
      "StavObjednavky": {
        "type": "object",
        "properties": {
          "external_id": {
            "type": "string"
          },
          "status": {
            "type": "string",
            "enum": [
              "new",
              "in_transit",
              "arrived",
              "converted",
              "cancelled"
            ]
          },
          "source": {
            "type": [
              "string",
              "null"
            ]
          },
          "customer": {
            "type": "object",
            "properties": {
              "name": {
                "type": [
                  "string",
                  "null"
                ]
              }
            }
          },
          "device": {
            "type": "object",
            "properties": {
              "name": {
                "type": [
                  "string",
                  "null"
                ]
              }
            }
          },
          "tracking": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "carrier": {
                  "type": "string"
                },
                "number": {
                  "type": "string"
                },
                "direction": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "enum": [
                    "inbound",
                    "outbound",
                    null
                  ]
                },
                "url": {
                  "type": [
                    "string",
                    "null"
                  ]
                }
              }
            }
          },
          "consent": {
            "type": [
              "object",
              "null"
            ],
            "properties": {
              "id": {
                "type": "string"
              },
              "signed_at": {
                "type": "string"
              },
              "method": {
                "type": "string"
              },
              "has_signature_image": {
                "type": "boolean"
              }
            }
          },
          "created_at": {
            "type": "string",
            "format": "date-time"
          },
          "updated_at": {
            "type": "string",
            "format": "date-time"
          },
          "arrived_at": {
            "type": [
              "string",
              "null"
            ],
            "format": "date-time"
          },
          "converted_at": {
            "type": [
              "string",
              "null"
            ],
            "format": "date-time"
          },
          "ticket_code": {
            "type": [
              "string",
              "null"
            ]
          },
          "ticket": {
            "$ref": "#/components/schemas/ZakazkaVeWebhooku"
          },
          "company": {
            "$ref": "#/components/schemas/PrijemceZakazky",
            "description": "Jen u servisu s víc firmami (pravidla v Nastavení → Firmy) – kdo zakázku přijímá."
          }
        }
      },
      "PrijemceZakazky": {
        "type": "object",
        "description": "Firma, která zakázku přijímá (víc firem / IČO v jednom servisu).",
        "properties": {
          "id": {
            "type": "string",
            "description": "Stabilní identifikátor: `main` = hlavní firma servisu, jinak id firmy. Posílá se zpět v `consent.company_id`.",
            "example": "main"
          },
          "name": {
            "type": [
              "string",
              "null"
            ]
          },
          "ico": {
            "type": [
              "string",
              "null"
            ],
            "description": "null = firma ještě nemá IČO"
          },
          "dic": {
            "type": [
              "string",
              "null"
            ],
            "description": "DIČ tak, jak je na dokladech z jobi; null u neplátce nebo bez DIČ"
          },
          "vat_payer": {
            "type": "boolean",
            "description": "Firma je plátce DPH"
          },
          "address": {
            "type": [
              "string",
              "null"
            ],
            "description": "Sídlo v jednom řádku"
          },
          "address_street": {
            "type": [
              "string",
              "null"
            ]
          },
          "address_city": {
            "type": [
              "string",
              "null"
            ]
          },
          "address_zip": {
            "type": [
              "string",
              "null"
            ]
          },
          "register_entry": {
            "type": [
              "string",
              "null"
            ],
            "description": "Zápis v obchodním / živnostenském rejstříku; null = není vyplněný"
          },
          "valid_on": {
            "type": "string",
            "format": "date",
            "description": "Jen u `preview=company`: den, ke kterému byla firma určena"
          }
        }
      },
      "ZakazkaVeWebhooku": {
        "type": [
          "object",
          "null"
        ],
        "description": "Zakázka v jobi, která z objednávky vznikla.",
        "properties": {
          "code": {
            "type": "string",
            "example": "IRPAZ2601527"
          },
          "status": {
            "type": "object",
            "properties": {
              "key": {
                "type": "string",
                "example": "in_progress"
              },
              "label": {
                "type": "string",
                "example": "V opravě"
              },
              "is_final": {
                "type": "boolean",
                "description": "Koncový stav (vydáno, nevyzvednuto…)"
              }
            }
          },
          "total": {
            "type": "number",
            "description": "Cena zakázky v Kč (provedené opravy po slevě)"
          },
          "updated_at": {
            "type": "string",
            "format": "date-time"
          }
        }
      },
      "NovaFaktura": {
        "type": "object",
        "required": [
          "items"
        ],
        "properties": {
          "kind": {
            "type": "string",
            "enum": [
              "invoice",
              "proforma",
              "credit_note"
            ],
            "default": "invoice",
            "description": "Faktura (řada FV), zálohová faktura (ZF), dobropis (DB)"
          },
          "status": {
            "type": "string",
            "enum": [
              "draft",
              "issued"
            ],
            "description": "Bez něj výchozí volba servisu (z výroby draft)"
          },
          "external_id": {
            "type": "string",
            "maxLength": 100,
            "description": "Vaše číslo dokladu",
            "v servisu jedinečné": null
          },
          "customer": {
            "type": "object",
            "description": "Odběratel. Pro status issued je povinný name, nebo customer_id.",
            "properties": {
              "name": {
                "type": "string",
                "maxLength": 300
              },
              "ico": {
                "type": "string",
                "description": "8 číslic"
              },
              "dic": {
                "type": "string"
              },
              "address": {
                "type": "string"
              },
              "email": {
                "type": "string",
                "format": "email"
              },
              "phone": {
                "type": "string"
              }
            }
          },
          "customer_id": {
            "type": "string",
            "format": "uuid",
            "description": "Zákazník z jobi; chybějící údaje se doplní z jeho karty"
          },
          "order_code": {
            "type": "string",
            "description": "Kód zakázky v jobi – faktura se k ní připojí (jen kind invoice)"
          },
          "related_invoice": {
            "type": "string",
            "description": "Id nebo číslo původní faktury; u dobropisu povinné"
          },
          "firma_id": {
            "type": "string",
            "format": "uuid",
            "description": "Firma servisu (víc IČO); jinak výchozí"
          },
          "branch_id": {
            "type": "string",
            "format": "uuid",
            "description": "Pobočka – údaje dodavatele a bankovní účet"
          },
          "issue_date": {
            "type": "string",
            "format": "date",
            "description": "Bez něj dnes"
          },
          "due_date": {
            "type": "string",
            "format": "date"
          },
          "due_days": {
            "type": "integer",
            "minimum": 0,
            "maximum": 365,
            "default": 14,
            "description": "Splatnost ve dnech místo due_date"
          },
          "taxable_date": {
            "type": "string",
            "format": "date",
            "description": "DUZP; bez něj datum vystavení. Zálohová faktura ho nemá."
          },
          "currency": {
            "type": "string",
            "enum": [
              "CZK",
              "EUR"
            ],
            "default": "CZK"
          },
          "payment_method": {
            "type": "string",
            "enum": [
              "cash",
              "card",
              "transfer",
              "other"
            ]
          },
          "prices_include_vat": {
            "type": "boolean",
            "default": false,
            "description": "unit_price všech položek je včetně DPH"
          },
          "notes": {
            "type": "string",
            "maxLength": 2000,
            "description": "Poznámka na faktuře"
          },
          "items": {
            "type": "array",
            "minItems": 1,
            "maxItems": 100,
            "items": {
              "type": "object",
              "required": [
                "name",
                "unit_price"
              ],
              "properties": {
                "name": {
                  "type": "string",
                  "maxLength": 500
                },
                "qty": {
                  "type": "number",
                  "exclusiveMinimum": 0,
                  "maximum": 1000000,
                  "default": 1
                },
                "unit": {
                  "type": "string",
                  "maxLength": 20,
                  "example": "ks"
                },
                "unit_price": {
                  "type": "number",
                  "description": "Cena za jednotku bez DPH (záporná jen u dobropisu)"
                },
                "vat_rate": {
                  "type": "number",
                  "enum": [
                    0,
                    12,
                    21
                  ],
                  "description": "Bez ní výchozí sazba servisu; neplátce DPH 0"
                }
              }
            }
          }
        }
      },
      "Faktura": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid"
          },
          "number": {
            "type": "string",
            "example": "FV2027-0042"
          },
          "kind": {
            "type": "string",
            "enum": [
              "invoice",
              "proforma",
              "credit_note"
            ]
          },
          "status": {
            "type": "string",
            "enum": [
              "draft",
              "issued",
              "sent",
              "paid",
              "overdue",
              "cancelled"
            ]
          },
          "external_id": {
            "type": [
              "string",
              "null"
            ]
          },
          "source": {
            "type": "string",
            "enum": [
              "api",
              "app"
            ],
            "description": "Vznikla přes API",
            "nebo v aplikaci": null
          },
          "variable_symbol": {
            "type": [
              "string",
              "null"
            ],
            "example": "120270042"
          },
          "currency": {
            "type": "string"
          },
          "issue_date": {
            "type": "string",
            "format": "date"
          },
          "due_date": {
            "type": "string",
            "format": "date"
          },
          "taxable_date": {
            "type": [
              "string",
              "null"
            ],
            "format": "date"
          },
          "paid_at": {
            "type": [
              "string",
              "null"
            ],
            "format": "date-time"
          },
          "payment_method": {
            "type": [
              "string",
              "null"
            ]
          },
          "subtotal": {
            "type": "number",
            "description": "Základ bez DPH"
          },
          "vat_amount": {
            "type": "number"
          },
          "rounding": {
            "type": "number",
            "description": "Zaokrouhlení na celé koruny"
          },
          "total": {
            "type": "number",
            "description": "K úhradě"
          },
          "supplier": {
            "type": "object",
            "properties": {
              "name": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "ico": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "dic": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "address": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "email": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "phone": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "bank_account": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "iban": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "swift": {
                "type": [
                  "string",
                  "null"
                ]
              }
            }
          },
          "customer": {
            "type": "object",
            "properties": {
              "name": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "ico": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "dic": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "address": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "email": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "phone": {
                "type": [
                  "string",
                  "null"
                ]
              }
            }
          },
          "customer_id": {
            "type": [
              "string",
              "null"
            ],
            "format": "uuid"
          },
          "order_code": {
            "type": [
              "string",
              "null"
            ]
          },
          "related_invoice": {
            "type": [
              "object",
              "null"
            ],
            "properties": {
              "id": {
                "type": "string",
                "format": "uuid"
              },
              "number": {
                "type": [
                  "string",
                  "null"
                ]
              }
            }
          },
          "notes": {
            "type": [
              "string",
              "null"
            ]
          },
          "items": {
            "type": "array",
            "description": "Jen v detailu jedné faktury",
            "items": {
              "type": "object",
              "properties": {
                "name": {
                  "type": "string"
                },
                "qty": {
                  "type": "number"
                },
                "unit": {
                  "type": [
                    "string",
                    "null"
                  ]
                },
                "unit_price": {
                  "type": "number"
                },
                "vat_rate": {
                  "type": "number"
                },
                "line_total": {
                  "type": "number"
                }
              }
            }
          },
          "qr_payment": {
            "type": [
              "string",
              "null"
            ],
            "description": "QR platba (SPAYD) – jen v detailu, jen u kladné částky s účtem"
          },
          "created_at": {
            "type": "string",
            "format": "date-time"
          },
          "updated_at": {
            "type": [
              "string",
              "null"
            ],
            "format": "date-time"
          }
        }
      },
      "WebhookFaktury": {
        "type": "object",
        "properties": {
          "event": {
            "type": "string",
            "enum": [
              "invoice.created",
              "invoice.paid",
              "invoice.cancelled"
            ]
          },
          "invoice": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "format": "uuid"
              },
              "number": {
                "type": "string"
              },
              "kind": {
                "type": "string"
              },
              "status": {
                "type": "string"
              },
              "external_id": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "source": {
                "type": "string",
                "enum": [
                  "api",
                  "app"
                ]
              },
              "variable_symbol": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "currency": {
                "type": "string"
              },
              "total": {
                "type": "number"
              },
              "issue_date": {
                "type": "string",
                "format": "date"
              },
              "due_date": {
                "type": "string",
                "format": "date"
              },
              "paid_at": {
                "type": [
                  "string",
                  "null"
                ],
                "format": "date-time"
              },
              "payment_method": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "customer_name": {
                "type": [
                  "string",
                  "null"
                ]
              }
            }
          },
          "updated_at": {
            "type": "string",
            "format": "date-time"
          }
        }
      },
      "WebhookKatalogu": {
        "type": "object",
        "description": "Tělo je stejné jako u dřívějšího „upozornění na změnu ceníku“, jen nově podepsané.",
        "properties": {
          "event": {
            "type": "string",
            "enum": [
              "catalog.changed"
            ]
          },
          "service": {
            "type": [
              "string",
              "null"
            ],
            "description": "Adresa servisu (slug)"
          },
          "at": {
            "type": "string",
            "format": "date-time"
          }
        }
      },
      "Webhook": {
        "type": "object",
        "properties": {
          "event": {
            "type": "string",
            "enum": [
              "order.converted",
              "ticket.status_changed",
              "ticket.completed",
              "order.cancelled",
              "ping"
            ]
          },
          "external_id": {
            "type": "string"
          },
          "source": {
            "type": [
              "string",
              "null"
            ]
          },
          "order_status": {
            "type": "string",
            "enum": [
              "new",
              "in_transit",
              "arrived",
              "converted",
              "cancelled"
            ]
          },
          "ticket_code": {
            "type": [
              "string",
              "null"
            ]
          },
          "status": {
            "type": [
              "object",
              "null"
            ],
            "properties": {
              "key": {
                "type": "string"
              },
              "label": {
                "type": "string"
              },
              "is_final": {
                "type": "boolean"
              }
            }
          },
          "total": {
            "type": [
              "number",
              "null"
            ]
          },
          "updated_at": {
            "type": "string",
            "format": "date-time"
          },
          "test": {
            "type": "boolean",
            "description": "Jen u zkušebního webhooku (event ping)"
          }
        }
      }
    }
  },
  "webhooks": {
    "objednavka": {
      "post": {
        "summary": "Oznámení o objednávce a zakázce (POST na adresu z Nastavení → Jobi Web a API → Upozornění)",
        "description": "Události: `order.converted` (z objednávky vznikla zakázka),\n`ticket.status_changed` (zakázka změnila stav), `ticket.completed`\n(zakázka přešla do koncového stavu), `order.cancelled` (servis\nobjednávku zrušil v jobi), `ping` (tlačítko Poslat zkušební webhook).\n\nHlavičky: `X-Jobi-Event`, `X-Jobi-Delivery` (id doručení – stejné při\nopakování, podle něj poznáte duplicitu) a `X-Jobi-Signature:\nsha256=<hex HMAC-SHA256 surového těla tajemstvím webhooku>`.\n\nOvěření v Node.js:\n```js\nimport crypto from \"node:crypto\";\nconst ocekavany = \"sha256=\" + crypto.createHmac(\"sha256\", process.env.JOBI_WEBHOOK_SECRET).update(surovéTělo).digest(\"hex\");\nconst ok = ocekavany.length === podpis.length && crypto.timingSafeEqual(Buffer.from(ocekavany), Buffer.from(podpis));\n```\n\nOdpovězte 2xx do 10 s. Výpadek, 5xx, 408 a 429 jobi zkusí znovu\n3× (po 1, 5 a 30 minutách); ostatní 4xx neopakuje.\n",
        "requestBody": {
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/Webhook"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "Přijato"
          }
        }
      }
    },
    "katalog": {
      "post": {
        "summary": "Změnil se ceník nebo sklad (stejná adresa a podpis jako u objednávek)",
        "description": "Událost `catalog.changed` – servis v jobi uložil změnu ceníku oprav\nnebo skladu. Typicky ji web použije ke spuštění přegenerování stránek\n(deploy hook) nebo k vyprázdnění vlastní cache; aktuální data si pak\nstáhne z `/catalog` a `/inventory` (cache na api.appjobi.com se obnoví\ndřív, než zpráva odejde). Víc změn krátce po sobě pošle jednu zprávu.\nChodí jen servisu, který ji u webhooku zaškrtne. Hlavičky, podpis\na opakování jsou stejné jako u webhooku objednávky.\n",
        "requestBody": {
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/WebhookKatalogu"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "Přijato"
          }
        }
      }
    },
    "faktura": {
      "post": {
        "summary": "Oznámení o faktuře (stejná adresa a podpis jako u objednávek)",
        "description": "Události: `invoice.created` (faktura byla vystavena – z API i z\naplikace), `invoice.paid` (označena jako zaplacená), `invoice.cancelled`\n(stornována). Chodí jen ty, které servis u webhooku zaškrtne\nv Nastavení → Jobi Web a API → Upozornění; z výroby jsou vypnuté. Hlavičky, podpis\na opakování jsou stejné jako u webhooku objednávky.\n",
        "requestBody": {
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/WebhookFaktury"
              }
            }
          }
        },
        "responses": {
          "200": {
            "description": "Přijato"
          }
        }
      }
    }
  }
} as const;
