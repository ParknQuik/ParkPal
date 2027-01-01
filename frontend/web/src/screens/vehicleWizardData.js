const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 40 }, (_, i) => CURRENT_YEAR - i);

const CAR_MAKES = [
  {
    id: 'toyota',
    name: 'Toyota',
    models: ['Vios', 'Camry', 'Corolla', 'RAV4', 'Fortuner', 'Innova', 'Hilux', 'Yaris', 'Wigo'],
  },
  {
    id: 'honda',
    name: 'Honda',
    models: ['City', 'Civic', 'Accord', 'CR-V', 'BR-V', 'HR-V', 'Jazz', 'Brio'],
  },
  {
    id: 'ford',
    name: 'Ford',
    models: ['Ranger', 'Everest', 'Focus', 'Escape', 'Mustang', 'Transit'],
  },
  {
    id: 'chevrolet',
    name: 'Chevrolet',
    models: ['Spark', 'Sail', 'Malibu', 'Trax', 'Colorado', 'Tahoe'],
  },
  {
    id: 'nissan',
    name: 'Nissan',
    models: ['Navara', 'GT-R', 'Juke', 'Almera', 'Patrol', 'X-Trail', 'Sylphy'],
  },
  {
    id: 'hyundai',
    name: 'Hyundai',
    models: ['Tucson', 'Santa Fe', 'Elantra', 'Accent', 'Kona', 'Staria', 'Palisade'],
  },
  {
    id: 'kia',
    name: 'Kia',
    models: ['Sorento', 'Sportage', 'Carnival', 'Seltos', 'Rio', 'Picanto', 'Forte'],
  },
  {
    id: 'mazda',
    name: 'Mazda',
    models: ['Mazda3', 'CX-5', 'CX-30', 'MX-5', 'BT-50', 'CX-90'],
  },
  {
    id: 'bmw',
    name: 'BMW',
    models: ['3 Series', '5 Series', 'X1', 'X3', 'X5', 'X7', 'iX', 'M3'],
  },
  {
    id: 'mercedes-benz',
    name: 'Mercedes-Benz',
    models: ['C-Class', 'E-Class', 'S-Class', 'GLA', 'GLC', 'GLE', 'GLS', 'A-Class'],
  },
  {
    id: 'audi',
    name: 'Audi',
    models: ['A3', 'A4', 'A6', 'Q3', 'Q5', 'Q7', 'e-tron', 'RS6'],
  },
  {
    id: 'volkswagen',
    name: 'Volkswagen',
    models: ['Golf', 'Passat', 'Tiguan', 'T-Roc', 'Multivan', 'ID.4'],
  },
  {
    id: 'tesla',
    name: 'Tesla',
    models: ['Model 3', 'Model Y', 'Model S', 'Model X', 'Cybertruck'],
  },
  {
    id: 'mitsubishi',
    name: 'Mitsubishi',
    models: ['Montero', 'Lancer', 'Mirage', 'Strada', 'Pajero', 'Xpander'],
  },
  {
    id: 'suzuki',
    name: 'Suzuki',
    models: ['Swift', 'Celerio', 'Vitara', 'Jimny', 'Dzire', 'Alto'],
  },
  {
    id: 'isuzu',
    name: 'Isuzu',
    models: ['D-Max', 'MU-X', 'ELF', 'N-Series'],
  },
];

const CAR_COLORS = [
  { name: 'White', hex: '#FFFFFF' },
  { name: 'Black', hex: '#000000' },
  { name: 'Silver', hex: '#C0C0C0' },
  { name: 'Gray', hex: '#808080' },
  { name: 'Metallic Gray', hex: '#5A5A5A' },
  { name: 'Red', hex: '#EF4444' },
  { name: 'Blue', hex: '#3B82F6' },
  { name: 'Navy Blue', hex: '#1E3A8A' },
  { name: 'Green', hex: '#10B77F' },
  { name: 'Forest Green', hex: '#228B22' },
  { name: 'Yellow', hex: '#FACC15' },
  { name: 'Orange', hex: '#F97316' },
  { name: 'Brown', hex: '#8B4513' },
  { name: 'Beige', hex: '#D2B48C' },
  { name: 'Gold', hex: '#FFD700' },
  { name: 'Bronze', hex: '#CD7F32' },
  { name: 'Purple', hex: '#A855F7' },
  { name: 'Pink', hex: '#EC4899' },
  { name: 'Sky Blue', hex: '#0EA5E9' },
  { name: 'Maroon', hex: '#800000' },
];

const COUNTRY_FORMATS = [
  {
    code: 'PH',
    name: 'Philippines',
    pattern: '^[A-Z]{3}-\\d{4}$',
    placeholder: 'AAA-1234',
    validation: (value) => /^[A-Z]{3}-\d{4}$/.test(value),
  },
  {
    code: 'US',
    name: 'United States',
    pattern: '^[A-Z0-9]{3,8}$',
    placeholder: 'ABC-1234 or ABC123',
    validation: (value) => /^[A-Z0-9]{3,8}$/.test(value),
  },
  {
    code: 'UK',
    name: 'United Kingdom',
    pattern: '^[A-Z]{2}\\d{2}\\s?[A-Z]{3}$',
    placeholder: 'AB12 CDE',
    validation: (value) => /^[A-Z]{2}\d{2}\s?[A-Z]{3}$/.test(value),
  },
  {
    code: 'JP',
    name: 'Japan',
    pattern: '^[A-Z0-9]{2,4}-\\d{2,4}$',
    placeholder: '12-34 or 123-45',
    validation: (value) => /^[A-Z0-9]{2,4}-\d{2,4}$/.test(value),
  },
  {
    code: 'AU',
    name: 'Australia',
    pattern: '^[A-Z0-9]{3}-\\d{3}$',
    placeholder: 'ABC-123',
    validation: (value) => /^[A-Z0-9]{3}-\d{3}$/.test(value),
  },
  {
    code: 'CA',
    name: 'Canada',
    pattern: '^[A-Z]{3}-\\d{3}$',
    placeholder: 'ABC-123',
    validation: (value) => /^[A-Z]{3}-\d{3}$/.test(value),
  },
  {
    code: 'DE',
    name: 'Germany',
    pattern: '^[A-Z0-9]{1,3}-[A-Z0-9]{1,3}$',
    placeholder: 'B-AB 1234',
    validation: (value) => /^[A-Z0-9]{1,3}-[A-Z0-9]{1,3}$/.test(value),
  },
];

// Styles factory function
export { YEARS, CAR_MAKES, CAR_COLORS, COUNTRY_FORMATS };
