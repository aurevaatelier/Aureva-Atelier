-- Categories become garment types: Kurtis, Dresses, Co-ord Sets.
-- Products are moved by their existing category relationship (never by name matching).
INSERT INTO categories (id, name, slug, description, "imageUrl", "sortOrder", "isActive", "createdAt", "updatedAt")
SELECT 'cat_kurtis', 'Kurtis', 'kurtis', 'Hand-embroidered Lucknowi kurtis.', "imageUrl", 1, true, now(), now()
FROM categories WHERE slug = 'chikankari-kurtis'
ON CONFLICT (slug) DO NOTHING;
INSERT INTO categories (id, name, slug, description, "imageUrl", "sortOrder", "isActive", "createdAt", "updatedAt")
SELECT 'cat_dresses', 'Dresses', 'dresses', 'Soft, breathable dresses for every day.', "imageUrl", 2, true, now(), now()
FROM categories WHERE slug = 'everyday-elegance'
ON CONFLICT (slug) DO NOTHING;
INSERT INTO categories (id, name, slug, description, "imageUrl", "sortOrder", "isActive", "createdAt", "updatedAt")
SELECT 'cat_coord_sets', 'Co-ord Sets', 'co-ord-sets', 'Matching sets, styled to wear together.', "imageUrl", 3, true, now(), now()
FROM categories WHERE slug = 'premium-collections'
ON CONFLICT (slug) DO NOTHING;

UPDATE products SET "categoryId" = (SELECT id FROM categories WHERE slug = 'kurtis')
WHERE "categoryId" = (SELECT id FROM categories WHERE slug = 'chikankari-kurtis');
UPDATE products SET "categoryId" = (SELECT id FROM categories WHERE slug = 'dresses')
WHERE "categoryId" = (SELECT id FROM categories WHERE slug = 'everyday-elegance');
UPDATE products SET "categoryId" = (SELECT id FROM categories WHERE slug = 'co-ord-sets')
WHERE "categoryId" = (SELECT id FROM categories WHERE slug = 'premium-collections');

-- Retire the old categories (hidden from the storefront and admin pickers; kept so nothing dangles).
UPDATE categories SET "isActive" = false
WHERE slug IN ('chikankari-kurtis', 'everyday-elegance', 'premium-collections');
